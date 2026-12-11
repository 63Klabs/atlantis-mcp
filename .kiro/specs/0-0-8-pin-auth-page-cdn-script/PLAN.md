# Sign-in pages load the Cognito browser SDK from a floating CDN version with no integrity check

> **Status**: Locked on 2026-12-11. Q1 to Q8 locked on 2026-12-10, Q9 on 2026-12-11. No open questions.
> **Issue**: [ISSUE.md](ISSUE.md) (spun off from [0-0-7-api-reference-page-is-blank-for-published](../0-0-7-api-reference-page-is-blank-for-published/PLAN.md), Decision Q6)
> **Reviewed against**: `dev` at `f7a8e31` on 2026-12-10 (same commit as `origin/test` and `origin/beta`). Working tree has uncommitted edits to `CHANGELOG.md` and `TODO.md` only. The four auth pages, `load-page.mjs`, `apply-settings.js`, and `settings.json` are unchanged since the issue's commit `2f39ddd`. Public read-only checks (npm registry, jsDelivr, one GET per page per stage) were run on 2026-12-10. No AWS credentials were used.
> **Second pass (2026-12-10)**: answers to Q1 to Q8 applied; all matched the recommendations. Re-checked: `@6` still resolves to `6.3.22`, the sha384 is unchanged, `latest` is still `10.0.0`, `stable-5` is `6.3.22`. New: the upstream Atlantis network template (`template-network-route53-cloudfront-s3-apigw` `v0.2.1/2026-12-08`) has a viewer-response CloudFront Function hook for static behaviors but no response headers policy. That changes the premise of Q6, so Q9 asks how to record the CSP follow-up.
> **Third pass (2026-12-11)**: Q9 answered B (the recommendation). `dev` is still at `f7a8e31`. Re-fetched the upstream network template (`v0.2.1/2026-12-08`, unchanged): `CloudFrontStaticFunctionViewerResponse` is a string parameter that takes one CloudFront Function ARN and is wired on the default behavior when the static origin is root (template lines 828-842) and on the `/${PathStatic}/*` behavior (lines 880-886). Confirmed that the AWS managed response headers policy `SecurityHeadersPolicy` exists (ID `67f7725c-6f97-4210-82d7-5512b31e9d03`, [CloudFront Developer Guide, managed response headers policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html)). No new conflicts; plan locked.

## 1. Summary

The login, register, forgot-password, and profile pages load `amazon-cognito-identity-js` from jsDelivr with the range `@6` and no `integrity` attribute. Whatever 6.x file jsDelivr serves runs on the pages where users type passwords and where the Cognito session is kept. All three stages serve this tag today. The issue is accurate.

Two findings changed the shape of the fix:

- **Pinning "today's version" and "the newest 6.x" are the same thing.** jsDelivr resolves `@6` to the highest stable 6.x release, and that is `6.3.22` today. Pinning `6.3.22` therefore changes no bytes that users already run, which keeps the verification small.
- **A failed SDK load already sends form fields into the page URL.** The forms have no `method` or `action`, and each page's script throws at `new AmazonCognitoIdentity.CognitoUserPool(...)` before it attaches its `submit` handler. If the SDK has not loaded (blocked, slow, or, after this change, rejected by the integrity check), pressing the button does a native GET to the same page with the email and password in the query string. An integrity hash adds one more way for the SDK to fail to load, so the fail-safe is part of this change (Decision Q3).

Also new since the issue: `amazon-cognito-identity-js@10.0.0` was published on 2026-12-10 and is now the npm `latest` tag. It is a rewrite with a different API and no `dist/amazon-cognito-identity.min.js` file. `@6` does not move to it, but any change from `@6` to `latest` or to an unpinned major would break every auth page. The 6.x line now carries the `stable-5` dist-tag.

Decided fix: pin `6.3.22` on jsDelivr with `integrity` and `crossorigin="anonymous"` as four identical literal tags, keep submit buttons disabled until the SDK has initialized and show a message if it never does, add a static-site guard test that fails on any unpinned or hash-less external script under `public/`, document the bump procedure, and verify on the test stage in a browser plus curl on every stage. No CSP in this spec. This follows the Redoc pattern from 0-0-7.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | Four pages load `…/amazon-cognito-identity-js@6/dist/amazon-cognito-identity.min.js` with a classic `<script src>` and no `integrity` or `crossorigin` | **Confirmed** | `public/login/index.html:55`, `public/register/index.html:113`, `public/forgot-password/index.html:99`, `public/profile/index.html:155` (paths under `application-infrastructure/src/static/`). The tag has been `@6` since it was added in `8e5ae3a` (2026-04-28, "added auth"); no spec recorded a reason for a range |
| 2 | `@6` is a range; today it returns the same bytes as `6.3.22` (112,313 bytes, published 2026-10-13) | **Confirmed** (2026-12-10, re-checked in the second pass) | `cmp` of the `@6` and `@6.3.22` files: identical, 112,313 bytes. Response header `x-jsd-version: 6.3.22`. `data.jsdelivr.com/v1/packages/npm/amazon-cognito-identity-js/resolved?specifier=6` returns `6.3.22`. npm time for `6.3.22`: 2026-10-13T22:25:38Z |
| 3 | Earlier 6.x dates, seven moves of the range in the past year, "each became live on every stage the day it was published" | **Partially confirmed** | Dates match npm exactly (`6.3.16` 2025-11-10 through `6.3.22` 2026-10-13; seven releases in the year to 2026-11-06, two of them on 2026-07-04). The "same day" part is approximate: jsDelivr's `s-maxage=43200` lets its edge serve the old file for up to 12 hours, and browsers keep it up to 7 days. The point stands: each release reached users with no deploy |
| 4 | Cache headers: `@6` is `public, max-age=604800, s-maxage=43200`; an exact version is `immutable` for a year | **Confirmed** | `@6`: `cache-control: public, max-age=604800, s-maxage=43200`. `@6.3.22`: `public, max-age=31536000, s-maxage=31536000, immutable` |
| 5 | All four pages create `CognitoUserPool(poolData)` with no custom storage | **Confirmed** | `login:64`, `register:126`, `forgot-password:112`, `profile:173`. `poolData` holds only `UserPoolId` and `ClientId`. No page references `localStorage`, `sessionStorage`, or `Storage:` |
| 6 | The bundle references `window.localStorage`, so the session is expected in same-origin `localStorage` | **Confirmed by reading; runtime check decided (Decision Q5)** | The 6.3.22 bundle probes `localStorage` with the test key `aws.cognito.test-ls` and uses the key prefix `CognitoIdentityServiceProvider.`. Verified on test during the browser checklist (section 6, step 5): after sign-in, Local Storage for the site origin holds keys starting `CognitoIdentityServiceProvider.<clientId>.`. Result recorded in `VERIFICATION.md` |
| 7 | The profile page sends the Cognito ID token as a bearer token to three endpoints | **Confirmed** | `getJwt` at `profile/index.html:179-188`; `Authorization: Bearer` at `:321` (profile), `:389` (key regenerate), `:448` (voucher redeem) |
| 8 | The pages share an origin with `/docs/` and, before the sibling fix, with a third-party Redoc script | **Confirmed, and the Redoc part is resolved** | Prod and test now serve Redoc `v2.5.4` with `integrity` and `crossorigin` (GET of `/docs/api/` on 2026-12-10). The Cognito SDK is the last unpinned third-party script on the origin |
| 9 | `load-page.mjs` skips `https://` scripts and inline scripts mentioning `amazon-cognito-identity`, so page tests never load the SDK | **Confirmed** | `src/static/tests/helpers/load-page.mjs:213-215` and `:257-259`. Tests install a mock instead (`setupCognitoMock`, `:118-146`) |
| 10 | The post-deploy build never fetches the SDK; Dependabot and `npm audit` cannot see it; no `package.json` lists it | **Confirmed** | No tracked file outside `.kiro/specs` and `TODO.md` names the package except the four pages. No `package.json` lists it. Dependabot is blind to more than this: its only npm entry points at `/application-infrastructure/src/`, which has no `package.json` (`.github/dependabot.yml:13-16`); that is owned by `0-0-8-prune-tests-and-ensure-automation` |
| 11 | SRI hash `sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi` | **Confirmed** (recomputed twice on 2026-12-10) | `openssl dgst -sha384 -binary exact.js \| openssl base64 -A` gives the same value. Provenance check: the npm tarball for `6.3.22` matches npm's published `dist.integrity` (`sha512-FcBgh4QS…J2Qiw==`), and its `dist/amazon-cognito-identity.min.js` is byte-identical to the jsDelivr file |
| 12 | jsDelivr sends `access-control-allow-origin: *`, so `integrity` with `crossorigin="anonymous"` works | **Confirmed** | Both URLs return `access-control-allow-origin: *` and `cross-origin-resource-policy: cross-origin` |
| 13 | No deprecation notice | **Confirmed, with a new fact** | `npm view amazon-cognito-identity-js deprecated` is empty. New: `10.0.0` was published 2026-12-10T16:31Z and is the `latest` tag. Its changelog says it replaces the version 6 API (`CognitoUserPool`, `CognitoUser`). jsDelivr returns 404 for `@10.0.0/dist/amazon-cognito-identity.min.js`. The 6.x line is tagged `stable-5` |
| 14 | Not checked in the issue: whether the deployed pages carry this tag | **Confirmed** (2026-12-10) | One GET per page on `mcp.atlantis.63klabs.net`, `mcp-beta.atlantis.63klabs.net`, and `d16wymzfzyj9xi.cloudfront.net`: all 12 serve the `@6` tag with no attributes. `Last-Modified` of `/login/`: prod and beta 2026-11-16, test 2026-12-10 |
| 15 | No Content-Security-Policy is attached | **Confirmed for response headers; upstream template checked** | No `content-security-policy` header (and no `x-frame-options`, `referrer-policy`, `strict-transport-security`, or `x-content-type-options`) on `/login/` for any stage on 2026-12-10. The published upstream network template `template-network-route53-cloudfront-s3-apigw` `v0.2.1/2026-12-08` (`s3://63klabs/atlantis/templates/v2/network/`) defines no `ResponseHeadersPolicy` resource or parameter. It does accept a CloudFront Function ARN for the viewer-response event on static behaviors (`CloudFrontStaticFunctionViewerResponse`, wired at its `FunctionAssociations`, template lines 828-842 for the default behavior and 880-886 for `/${PathStatic}/*`). The deployed stacks' parameter values were not inspected (no AWS credentials) |
| 16 | Expected behavior: "show a clear message if the SDK fails to load, instead of failing on the first click" | **Partially confirmed; the failure is worse than stated. Runtime check decided (Decision Q5)** | The page script throws at the `CognitoUserPool` constructor (for example `login:64`) before `addEventListener('submit', …)` (`login:80`). The forms have no `method` or `action` (`login:26`, `register:27`, `register:66`, `forgot-password:27`, `forgot-password:50`) and the inputs carry `name` attributes (`login:34` `name="password"`, `register:35`, `forgot-password:59`). With no listener, the button performs a native GET to the same page with the fields in the query string. The same happens today during the time the SDK is still downloading. The profile page is not affected this way: its forms are inside `#profile-content`, which stays hidden (`profile:35`). Verified on test before and after the change by blocking `cdn.jsdelivr.net` in DevTools and submitting the login form with dummy values (section 6, step 5) |
| 17 | `ARCHITECTURE.md` line 858 ("loaded from CDN") and line 1000 (technology list) | **Confirmed, lines moved** | Now `ARCHITECTURE.md:885` and `:1027` |
| 18 | Every auth flow must be re-walked on the version chosen | **Partially confirmed; decided (Decision Q5)** | Needed for any version change to different bytes. For `6.3.22` the bytes are the ones users run today (claim 2), so the reduced browser checklist is used. The bump procedure requires walking every write flow for any future bump |

## 3. Current state

```text
Visitor browser
  -> CloudFront (upstream Atlantis network stack, not editable here)
     -> S3 static bucket  <stage>/public/{login,register,forgot-password,profile}/index.html
  -> https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6/...   (third party, resolved at view time)
  -> https://cognito-idp.<region>.amazonaws.com/                    (SDK calls, SRP sign-in)
  -> API base URL /mcp/auth/*                                        (profile page, bearer ID token)

PostDeploy build (buildspec-postdeploy.yml)
  pre_build: src/static  npm install, npm test (jsdom), npm audit fix --force --omit=dev, npm audit --omit=dev
             tests/postdeploy-verify  npm ci, npm test (includes docs-page-tests for Redoc)
  build:     01-05; 04 copies src/static/public, runs apply-settings.js, aws s3 sync --delete
```

- **Page layout.** Each auth page ends with the same script order: the copyright stamp, the SDK tag, `password-validator.js?v={{{settings.assetVersion}}}` (not on login), then one IIFE that reads `{{{settings.cognitoUserPoolId}}}` and `{{{settings.cognitoClientId}}}` and builds the pool. 0-0-6-password-reset fixed that order (`.kiro/specs/0-0-6-password-reset/tasks.md:116`).
- **Token substitution.** `apply-settings.js` replaces `{{{settings.<key>}}}` in `.html` and `.json` files only (`postdeploy-scripts/apply-settings.js:241`). Tokens whose key is missing are left in place without a warning (`:48-67`). The Cognito IDs come from CLI flags, not `settings.json` (`:212-217`).
- **Test harness.** `src/static/tests` (13 suites, 268 tests, all passing locally on 2026-12-10) load the real HTML with `loadPage`, which substitutes a hard-coded copy of the settings (`load-page.mjs:28-34`; it does not read `settings.json`), install a mock SDK, and run the page scripts while skipping CDN tags. Scripts run through `new Function`, so a test that deletes `window.AmazonCognitoIdentity` before `executePageScripts` exercises the SDK-missing path with no helper change (`executePageScripts`, `load-page.mjs:190-273`). `login-unverified-tests.jest.mjs` does not load `login/index.html` at all; it copies the page's DOM and logic into the test (`:28-52`), so it cannot catch changes to the real login page.
- **Prior decision to follow.** 0-0-7 pinned Redoc as two named constants (`REDOC_VERSION`, `REDOC_INTEGRITY`) in `postdeploy-scripts/resolve-and-render-spec.js:22-24`, emitted `integrity` and `crossorigin="anonymous"` (`:195`), added a visible fallback and `<noscript>`, added `tests/postdeploy-verify/docs-page-tests.jest.mjs`, and documented the bump in `docs/developer/api-reference-page.md` (hash command, cross-check against a second host, browser check on test). Its verification was a `VERIFICATION.md` with a curl and browser check per stage.
- **Why the SDK floats.** Nothing in the 0-0-3, 0-0-5, or 0-0-6 specs discusses the range; it reads as the default copy-paste from the SDK README, not a decision to preserve.
- **Upstream edge options.** The upstream network template (`v0.2.1`) supports CloudFront access logging (`CloudFrontLoggingVersion`, default `v1`, active only when a log bucket resolves) and viewer-request and viewer-response CloudFront Functions on static behaviors. It has no response headers policy.

## 4. Review

### 4.1 Security

- **Trust boundary.** The SDK runs with full access to the page: typed passwords, the `localStorage` session (claim 6), and the ID token it sends to the API (claim 7). Today jsDelivr and the npm publishers of the 6.x line decide what code runs there, with no review step in this repository. An exact version plus `integrity` makes the browser refuse any other bytes. This is hardening against a supply-chain or CDN compromise; no exploit or incident is known.
- **Fail closed, but safely.** With SRI, a mismatch blocks the script. Today's page code then fails open in one respect: the native form submission puts the email and password into the URL (claim 16). Where that URL goes: the user's own history and URL autocomplete, and the request line seen by CloudFront. The upstream template enables CloudFront access logging by default when a log bucket resolves, so query strings may also reach access logs; whether this deployment logs was not inspected. The default `Referrer-Policy` (`strict-origin-when-cross-origin`) keeps the query string out of cross-origin `Referer` headers. This is exposure of a user's own credential, not something an outside party can trigger on demand, but the spec directory is public, so the plan states the mechanism and the fix without more detail. Disabled-until-ready submit buttons close it (Decision Q3): per the HTML standard, implicit submission (Enter in a field) does nothing when the form's default button is disabled ([WHATWG HTML, implicit submission](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission)).
- **Provenance of the hash.** The hash is computed from bytes that match the npm registry, not only from what the CDN serves (D3). The npm-tarball check replaces the Redoc procedure's cross-check against a second CDN.
- **Major-version trap.** `10.0.0` removes the global-script bundle and the v6 API. The guard test (Decision Q4) rejects `@latest`, bare package URLs, and ranges.
- **CSP.** None exists, and none is added here (Decision Q6). Two compliant routes exist for later work: a `<meta http-equiv="Content-Security-Policy">` in the pages (needs `'unsafe-inline'` or per-stage hashes because inline scripts change at deploy time, plus a stage-specific `connect-src`; cannot set `frame-ancestors` or reporting), or a CloudFront Function owned by this repository and passed to the upstream `CloudFrontStaticFunctionViewerResponse` parameter, which can set CSP and the other missing security headers without editing the upstream template. AWS publishes a sample function that does this ([aws-samples/amazon-cloudfront-functions, add-security-headers](https://github.com/aws-samples/amazon-cloudfront-functions/blob/main/add-security-headers/index.js)). The second route was not known when Q6 was answered. Decision Q9 records both follow-ups outside this spec: the upstream report asks for a native response headers policy parameter, and a Future `TODO.md` line tracks the in-repo function route (section 9.2).
- **No IAM, secrets, or Lambda changes.** The Cognito pool and client IDs in the pages are public identifiers by design.

### 4.2 Software engineering

- **Where the change lands.** Four HTML files under `src/static/public`, one new test file under `src/static/tests`, and docs. No generator, Lambda, template, `apply-settings.js`, `settings.json`, or `load-page.mjs` change (D5, D7).
- **One definition.** Four identical literal tags (Decision Q2). The guard test requires every tag for the same package to be identical across pages, which gives the single-source guarantee without the silent-token failure in `apply-settings.js:48-67`.
- **Fail-safe markup and existing tests.** Submit buttons start as `disabled` in markup and are enabled at the end of each IIFE once the pool and handlers are set up (Decision Q3). `executePageScripts` runs the IIFE against the mock, so existing tests that click or assert on buttons after initialization should keep passing; the implementation runs the full `src/static` suite to confirm. Tests that assert `disabled === false` after an error path (`login-unverified-tests.jest.mjs:314`, `forgot-password/forgot-password-errors.jest.mjs:225` and others) run after initialization. Two harness constraints: the SDK-missing check must not contain the text `amazon-cognito-identity` (the helper skips such inline scripts, `load-page.mjs:257`), so it tests `typeof AmazonCognitoIdentity`; and the failure-path tests delete `window.AmazonCognitoIdentity` before `executePageScripts`.
- **Guard test.** New `src/static/tests/external-scripts-pinned.jest.mjs` (Decision Q4) scans every `public/**/*.html` file as raw text (no network), finds `<script src>` and `<link rel="stylesheet|preload|modulepreload" href>` with an absolute URL, and requires: host `cdn.jsdelivr.net` (allowlist), an exact `MAJOR.MINOR.PATCH` in the path, an `integrity` value starting `sha384-` or `sha512-`, and `crossorigin="anonymous"`; and requires all tags for the same package to be identical. Plain `<a href="https://…">` links are out of scope. The Redoc page is generated, not in `public/`, and stays covered by `docs-page-tests.jest.mjs`.
- **Test rules.** Jest `*.jest.mjs`, no child processes, no network. New code uses 2-space indentation, matching `load-page.mjs`.
- **Docs to update.** `ARCHITECTURE.md:885` and `:1027` (say "pinned version with an integrity hash"), a new developer page `docs/developer/static-site-cdn-scripts.md` for the bump procedure (linked from `docs/developer/api-reference-page.md`), and a `CHANGELOG.md` v0.0.8 **Security** entry for the static site.
- **Overlap with `0-0-8-lint-indent-and-code-style`** (being continued in parallel; not edited here). That spec's open Q3 recommends Lambda-only lint scope. The answers here narrow the overlap: this spec edits the four page HTML files (ESLint does not read them) and adds one new test file, and no longer edits `load-page.mjs` (D7), so the lint spec's concern about keeping `load-page.mjs` line numbers stable does not arise from this side. If the lint spec's Q3 brings `src/static` into scope, the new guard test must pass that config; whichever spec lands second rebases. This spec does not change `public/js/password-validator.js`, so no `assetVersion` bump comes from here.

### 4.3 Cloud engineering

- **Topology.** The change is client side. The browser fetches the SDK from jsDelivr after the page arrives from CloudFront and S3; nothing in the pipeline touches jsDelivr. After the change the immutable exact-version URL is cached in browsers for a year.
- **Build impact.** The guard test runs in `buildspec-postdeploy.yml` `pre_build` (`:49-53`), before any static file is synced, so a failing guard blocks publishing the static site for that stage.
- **Stages.** Test uses `CachingDisabled` on its CloudFront domain (the upstream template forces this for DEV and TEST), so it shows a new page right after PostDeploy and is the place for the browser check. Beta and prod use `Managed-CachingOptimized` with a 24-hour default TTL; invalidation is handled by a separate stack that reacts to S3 events (sibling Decision Q7). The per-stage curl check confirms each stage.
- **Host choice.** jsDelivr at the exact version (Decision Q1). Not a production dependency of `src/static`, which avoids `npm audit fix --force --omit=dev` (`buildspec-postdeploy.yml:56`) jumping to `10.x`.
- **Cost, IAM, quotas.** None.
- **Rollback.** Revert the commit and rerun PostDeploy; `aws s3 sync --delete` replaces the pages.
- **Observability.** Nothing reports a page whose SDK failed to load. The visible message is the only signal, and it reaches the user, not the operator. A post-deploy check of served tags is not added (section 7).

## 5. Gaps and observations

- The issue frames "pin today's `6.3.22`" and "bump to the newest 6.x" as alternatives. They are the same version by construction (D1).
- The issue does not mention the native form submission (claim 16). It is fixed here (Decision Q3).
- `10.0.0` and the `stable-5` tag (claim 13) are new since the issue. A v10 migration is a rewrite of every auth page's script, recorded as a Future `TODO.md` line (Decision Q8 a).
- `login-unverified-tests.jest.mjs` tests a copy of the login page. It is handed to `0-0-8-prune-tests-and-ensure-automation` (Decision Q8 b).
- `settings.json` `assetVersion` is `0-0-6` and stays correct because this spec does not edit `password-validator.js`.
- The deployed network stacks' parameter values (logging bucket, viewer functions) were not inspected (no AWS credentials). They matter only for how far a native GET with credentials travels today, which this spec removes, and for a future CSP.
- The upstream network template has a viewer-response function hook and no response headers policy (claim 15). Q6 was answered on the premise that headers need an upstream change; Decision Q9 records the upstream request and tracks the in-repo route as a Future `TODO.md` line. A viewer-response function would apply to every static path, including `/docs/` (Redoc), so its CSP must allow both page families; that is a design point for the follow-up, not for this spec.
- Ordering: this spec is in the first 0.0.8 group, ahead of `prune-tests-and-ensure-automation` and the later profile-page item (`TODO.md:19`). The profile item must use the v6 API on the pinned version and is held to the guard test (Decision Q8 c).

## 6. Proposed approach

What will be built, in order. CSP and other security headers are out of scope (Decision Q6); their follow-ups are recorded outside this spec (Decision Q9, section 9.2) and change nothing below.

1. **Pin the SDK on all four pages.** In `login`, `register`, `forgot-password`, and `profile` `index.html`, replace the `@6` URL with `https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js` and add `integrity="sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi"` and `crossorigin="anonymous"`. The four tags are byte-identical literals. At implementation time, resolve `@6` again, pin whatever it resolves to, and recompute and provenance-check the hash against the npm tarball's `dist.integrity`. Keep the script order from 0-0-6.
2. **Make a failed load safe and visible.** Start every form submit button on the four pages as `disabled` in markup: `#login-btn` (`login:37`), `#register-btn` and `#verify-btn` (`register:46`, `:72`), `#reset-btn` and `#confirm-btn` (`forgot-password:33`, `:70`), and `#voucher-btn` and `#change-password-btn` (`profile:95`, `:129`). The `type="button"` controls (resend, copy, regenerate, log out) do not submit a form and are not changed. At the top of each page IIFE, if `typeof AmazonCognitoIdentity === 'undefined'`, write a message to the page's existing `role="alert"` element (`#login-error`, `#register-error`, `#reset-error`, `#profile-error`), hide the profile "Loading" block, and return with the buttons still disabled. Otherwise enable the buttons once the pool and handlers are set up. Add a `<noscript>` note to each page. The check does not contain the string `amazon-cognito-identity`.
3. **Add tests.** New `src/static/tests/external-scripts-pinned.jest.mjs` scanning `public/**/*.html` with the rules in section 4.2 (host allowlist `cdn.jsdelivr.net`, exact version, `sha384-`/`sha512-` integrity, `crossorigin="anonymous"`, identical tags per package). Failure-path tests per page that load the real HTML with `loadPage`, delete `window.AmazonCognitoIdentity`, run `executePageScripts`, and assert the message is shown and every submit button is disabled; and normal-path assertions that every submit button is enabled after initialization with the mock. No change to `load-page.mjs`. Run the full `src/static` suite.
4. **Docs and changelog.** New `docs/developer/static-site-cdn-scripts.md` with the bump procedure: pick the newest release in the 6.x line (the major is fixed; a move to 10.x is the migration item, not a bump), confirm the file exists on jsDelivr, compute the sha384, check provenance against the npm tarball's `dist.integrity`, edit the four tags in one commit, run `src/static` tests, and on test walk every auth flow including the write flows (register, reset, change password, key regenerate, voucher) because the bytes differ. Link it from `docs/developer/api-reference-page.md`. Update `ARCHITECTURE.md:885` and `:1027`. Add a v0.0.8 **Security** entry for the static site with the spec link, stating the affected releases and that no user action is needed. Monitoring of new releases belongs to `0-0-8-prune-tests-and-ensure-automation` (Decision Q7).
5. **Verify** in `VERIFICATION.md`. Before the change, on test, block `cdn.jsdelivr.net` and record what the login form does on submit (claim 16 baseline). After the change reaches test: open each of the four pages with DevTools and confirm no integrity, CORS, or script errors; `typeof AmazonCognitoIdentity` is `'object'`; every submit button on every form becomes enabled (on the profile page after sign-in); sign in, load the profile, sign out; confirm the `CognitoIdentityServiceProvider.<clientId>.` keys in Local Storage (claim 6). With jsDelivr blocked, confirm the message shows, the buttons stay disabled, and the URL gains no query string. Then curl the four pages on beta and prod after each PostDeploy and confirm the pinned tag with both attributes.

Alternatives considered and not chosen:

| Alternative | Why not |
|-------------|---------|
| Self-host a vendored copy under `public/js/` | 112 KB vendored file that only a manual procedure updates, plus a cache-bust change per bump. Stays the fallback if jsDelivr becomes unreliable |
| Production dependency of `src/static`, copied at build | `npm audit fix --force --omit=dev` in the PostDeploy buildspec can jump to `10.x`, which has no browser bundle at that path; adds a production dependency against `AGENTS.md` 5.2 |
| Two `settings.json` keys substituted by `apply-settings.js` | A missing key is left in the URL silently; the test helper and guard test would need token handling; a stage override could diverge from the tested build |
| Message only, without disabled-until-ready buttons | A click during a slow download still submits natively |
| Pin the major path `@6` with a stronger test | A range cannot carry a stable hash |
| Migrate to `10.x` now | A rewrite of every page's auth code for a pinning fix |
| Remove `name` attributes or add `method="post"` | Removing `name` can weaken password-manager behavior; `POST` to an S3 origin still sends the password to CloudFront |
| CSP in this spec (meta tag or viewer-response function) | Separate change with its own breakage risk (Decision Q6) |
| Headless browser tests | Large new dev dependency and a browser in CodeBuild (Decision Q5) |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Disabled-until-ready submit buttons, SDK-missing message, `<noscript>` on the four pages | Include (Decision Q3) | Required for a safe SRI failure; the issue's own expected behavior | S | Low to medium (touches every auth form) |
| Guard test for external scripts under `public/` | Include (Decision Q4) | Keeps future pages and the profile work pinned | S | Low |
| Bump procedure doc, `ARCHITECTURE.md` lines, CHANGELOG | Include | `AGENTS.md` section 9; a pin needs a procedure | S | Low |
| Migrate the auth pages to `amazon-cognito-identity-js` 10.x | Spin off: Future `TODO.md` line (Decision Q8 a, confirmed) | 6.x is now `stable-5`; 10.x is a different API | L | Medium |
| Monitoring of pinned CDN versions (Redoc and Cognito SDK) | Spin off: add to `0-0-8-prune-tests-and-ensure-automation` (Decision Q7, confirmed). A per-release check in the `prepare-release` skill is a candidate for that spec | Dependabot and the update skills cannot see CDN URLs | S | Low |
| `login-unverified-tests.jest.mjs` tests a copy of the login page | Spin off: add to `0-0-8-prune-tests-and-ensure-automation` (Decision Q8 b, confirmed) | Same copy-based pattern that spec already targets | S | Low |
| Profile-page item must use the v6 API on the pinned version and pass the guard test | Spin off: one-line note on `TODO.md:19` (Decision Q8 c, confirmed) | Keeps the later profile work from reintroducing a floating tag | S | Low |
| Ask Atlantis for response-headers-policy support in the network template | Spin off: add to `0-0-8-upstream-alias-integration-report` (Decision Q6, confirmed; wording per Decision Q9, section 9.2) | The upstream template has no response headers policy; the viewer-response hook needs a function per application | S | Low |
| CSP and security headers for the static site through an in-repo viewer-response CloudFront Function | Spin off: Future `TODO.md` line (Decision Q9, confirmed) | Compliant route that works today without upstream changes (claim 15) | M | Medium |
| Post-deploy check of served script tags | Note only | The pin and the guard test remove the drift it would catch; the sibling spec made the same call | M | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A wrong or stale hash blocks the SDK and every sign-in page stops working | Hash computed from bytes checked against the npm tarball; guard test requires the attribute; browser check on test before promotion; the user sees a message instead of a silent failure |
| jsDelivr removes or changes the file at the exact path | The browser refuses it and the message shows; self-hosting is the documented fallback |
| Disabled-until-ready buttons stay disabled after a page script error unrelated to the SDK | Buttons are enabled only after setup succeeds; tests cover both the normal and the SDK-missing path on each page with the real HTML; the browser checklist confirms every button enables |
| The reduced checklist (Decision Q5) misses a broken write flow | The SDK bytes are unchanged; the new markup on write-flow forms is covered by the "every button enables" check and the jsdom tests. Any future bump to different bytes walks every write flow (bump procedure) |
| Existing tests that copy page logic stay green while the real page changes | New failure-path tests load the real HTML; the copy-based login test is handed to the prune spec |
| The lint spec changes `src/static` at the same time | Overlap is limited to the new test file (section 4.2); 2-space style; second to land rebases |
| A later bump to `10.x` is done as a simple version edit | The bump procedure and the guard test's documentation state that the major is fixed to 6 and point to the migration item |
| Beta and prod serve the old pages for up to 24 hours after the sync | Invalidation is owned by a separate stack (sibling Decision Q7); the per-stage curl check catches a stale page |
| The origin keeps no CSP or security headers | Accepted for this spec (Decision Q6); upstream request and in-repo route both recorded (Decision Q9) |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| Q1 | **A.** Serve the SDK from jsDelivr at the exact version with `integrity` and `crossorigin="anonymous"` | Matches the Redoc decision, adds nothing to the build; the hash gives the same guarantee as a vendored copy for this threat. Self-hosting stays the fallback |
| Q2 | **A.** Four identical literal tags; the guard test requires them to match | The token path fails silently (`apply-settings.js:48-67`); the guard test gives the single-source guarantee without touching the build |
| Q3 | **A.** Disabled-until-ready submit buttons, SDK-missing message in each page's alert element, and `<noscript>`, on all four pages | Closes the native-submit path, including during slow downloads |
| Q4 | **A.** New `src/static/tests/external-scripts-pinned.jest.mjs` for `public/**/*.html`, with host allowlist `cdn.jsdelivr.net` | Runs on raw files with no build step; Redoc already has its own test; a new third-party host becomes a deliberate edit |
| Q5 | **A.** Browser checklist on test plus curl on beta and prod, recorded in `VERIFICATION.md`; write flows walked only when the bytes differ | `6.3.22` is the file users already run; the checklist covers the attributes and the new markup. The bump procedure requires all flows for future bumps |
| Q6 | **C.** No CSP in this spec; add a line to `0-0-8-upstream-alias-integration-report` asking for response-headers-policy support in the network template | The right owner for header policy; the upstream report already exists in 0.0.8. Wording and the in-repo follow-up set by Decision Q9 |
| Q7 | **A.** Document the bump procedure here; hand monitoring of both CDN pins to `0-0-8-prune-tests-and-ensure-automation` | That spec owns dependency monitoring and runs after this one. A `prepare-release` check is recorded there as a candidate |
| Q8 | **Create (a), (b), and (c).** (a) Future `TODO.md` line for the 10.x migration; (b) add `login-unverified-tests.jest.mjs` to the prune spec's list; (c) one-line note on the existing profile-page item in `TODO.md` | Each is separable and small to record; none delays the pin |
| Q9 | **B.** Keep Q6. Word the upstream report line as a request for an optional response headers policy parameter on static behaviors (custom policy ID or the managed `SecurityHeadersPolicy`), noting that the existing `CloudFrontStaticFunctionViewerResponse` hook needs a function per application. Also add a Future `TODO.md` line for security headers and CSP on the static site through an in-repo viewer-response CloudFront Function, listing its open design points | The upstream request covers the cheaper native option; the origin sends no security headers today, so tracking the route that works without upstream changes keeps that work from waiting on upstream. Adds one `TODO.md` line and changes nothing in this spec's build |

### 9.1 Decided by investigation (accepted; not changed by the user)

| # | Choice | Why |
|---|--------|-----|
| D1 | Pin the version that `@6` resolves to at implementation time (`6.3.22` on 2026-12-10) | `@6` always serves the newest stable 6.x, so both options in the issue name the same version, and users already run these bytes |
| D2 | Stay on the 6.x major line. No `10.x` work in this spec | `10.x` replaces the API every page uses and has no global-script bundle |
| D3 | Use `sha384` and require npm-tarball provenance in the procedure | Same algorithm as Redoc; binds the hash to the published release |
| D4 | Do not edit upstream Atlantis templates or the CloudFront distribution | `AGENTS.md` 2.1 |
| D5 | Do not change `apply-settings.js`, `settings-loader.js`, or `settings.json` | Follows from Decision Q2 |
| D6 | Land on `dev` in the normal verify pass, before the profile-page item | `TODO.md` ordering; the guard test then covers the profile work |
| D7 | Do not edit `src/static/tests/helpers/load-page.mjs`; failure-path tests delete the mock global instead | The helper already supports it (section 3); keeps line numbers stable for the lint spec |

### 9.2 Actions outside this spec (for the user; not made by this skill)

Each item gives the exact text to add. None of these is made by this skill.

1. `TODO.md`, Future section, after "Redoc 3 migration" (`TODO.md:30`). Decision Q8 a.

   ```markdown
   - [ ] Migrate the auth pages to `amazon-cognito-identity-js` 10.x (new API, no global-script bundle; 6.x is `stable-5`)
   ```

2. `TODO.md`, Future section, directly after item 1. Decision Q9.

   ```markdown
   - [ ] Security headers and CSP for the static site through an in-repo viewer-response CloudFront Function passed to the network stack's `CloudFrontStaticFunctionViewerResponse` parameter (network template v0.2.1 or later). Open points: where the function is defined and how its ARN reaches the network stack's parameters through the SAM config repository; whether the deployed network stacks already pass a viewer-response function; the per-request function cost; the function covers every static path, including `/docs/` (Redoc); CSP needs `'unsafe-inline'` or hashes for the inline page scripts and a stage-specific `connect-src` for Cognito and the API. Drop or simplify if Atlantis adds response headers policy support (see specs/0-0-8-upstream-alias-integration-report and specs/0-0-8-pin-auth-page-cdn-script, Decision Q9)
   ```

3. `TODO.md:19` (profile-page item), appended to the end of the line. Decision Q8 c.

   ```markdown
    Must use the v6 API (`CognitoUserPool`, `CognitoUser`) on the SDK version pinned by specs/0-0-8-pin-auth-page-cdn-script, and new pages must pass `src/static/tests/external-scripts-pinned.jest.mjs`.
   ```

4. `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/ISSUE.md`, under "Tests that check a copy instead of the real code" (its line 48). Decision Q8 b.

   ```markdown
   - `application-infrastructure/src/static/tests/login-unverified-tests.jest.mjs` copies the login page's DOM and logic into the test (lines 28-52) instead of loading `public/login/index.html` with `loadPage`, so it cannot catch changes to the real page. Found in `0-0-8-pin-auth-page-cdn-script`.
   ```

5. `.kiro/specs/0-0-8-prune-tests-and-ensure-automation/ISSUE.md`, under "Dependency monitoring" (its line 52). Decision Q7.

   ```markdown
   - Pinned CDN scripts are invisible to Dependabot, `npm audit`, and the update skills: Redoc (`REDOC_VERSION` and `REDOC_INTEGRITY` in `application-infrastructure/postdeploy-scripts/resolve-and-render-spec.js`) and `amazon-cognito-identity-js` (the four auth pages under `application-infrastructure/src/static/public/`). Add a way to learn about new releases and advisories for both. Candidate: a per-release check in the `prepare-release` skill. Bump procedures: `docs/developer/api-reference-page.md` and `docs/developer/static-site-cdn-scripts.md`. Found in `0-0-8-pin-auth-page-cdn-script`.
   ```

6. `.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md`, as a new section after "Finding 3" and before "Expected outcome", matching the existing `## Finding N:` headings. Its Summary and "To do in this repository" list may need a matching line when the report is next edited. Decisions Q6 and Q9.

   ```markdown
   ## Finding 4: the network template has no response headers policy for static behaviors

   `template-network-route53-cloudfront-s3-apigw` (`v0.2.1/2026-12-08`) has no response headers policy resource or parameter, so a stack built from it sends no `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, or `Referrer-Policy`. The only way to add them today is the `CloudFrontStaticFunctionViewerResponse` parameter, which needs every application to write, deploy, and pay per request for its own CloudFront Function. Request: an optional parameter that attaches a response headers policy to the static behaviors, accepting a custom policy ID or a managed policy such as `SecurityHeadersPolicy`, with an empty default so existing stacks do not change. Found in `0-0-8-pin-auth-page-cdn-script`.
   ```

## 10. Open questions and recommendations

No open questions.
