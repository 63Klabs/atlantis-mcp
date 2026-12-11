# Requirements Document

## Introduction

**The sign-in pages load one exact, integrity-checked copy of the Cognito browser SDK, and a page whose SDK did not load cannot submit its forms.** The login, register, forgot-password, and profile pages load `amazon-cognito-identity-js` from jsDelivr with the range `@6` and no `integrity` attribute, so any new 6.x file runs on the pages where users type passwords and where the Cognito session is kept, with no deploy in between. This feature pins the four tags to `6.3.22` with a Subresource Integrity hash and `crossorigin="anonymous"`, keeps every form submit button disabled until the SDK has initialized, shows a message when it never does, adds a guard test that fails on any unpinned or hash-less external script under `public/`, documents the bump procedure, and verifies the result on the test stage.

See [ISSUE.md](ISSUE.md) for the problem report and [PLAN.md](PLAN.md) for the probes, the review, and the locked decisions (Q1 to Q9, D1 to D7). The plan is locked. ISSUE.md is background; PLAN.md is the source of truth where they differ.

### Guiding constraints

1. **Pin what users already run.** `@6` resolves to `6.3.22`, and that is the version pinned (D1). The bytes users run do not change, which keeps verification small (Decision Q5).
2. **Four identical literal tags, guarded by a test** (Decision Q2). No settings token, no build step, no change to `apply-settings.js`, `settings-loader.js`, or `settings.json` (D5).
3. **Fail closed and visibly.** A page whose SDK did not load keeps its submit buttons disabled and says why (Decision Q3).
4. **Tests run where builds run.** New tests go in `application-infrastructure/src/static/tests`, which `buildspec-postdeploy.yml` runs in `pre_build` before any static file is synced. They read no network. `tests/helpers/load-page.mjs` is not edited (D7).
5. **No infrastructure change.** No template, CloudFront, IAM, pipeline, buildspec, or upstream Atlantis template change (D4). No Content-Security-Policy or response headers in this spec (Decision Q6).
6. **Existing conventions.** Workspace test rules (Jest `*.jest.mjs`, direct Jest invocation, timeouts, no `npm test` from inside a test, no child processes), `>!` security comments, the Markdown and JSDoc documentation standards, the application changelog convention, and 2-space indentation in new code (the sibling `0-0-8-lint-indent-and-code-style` spec standardizes on it).
7. **Prove it on test, unattended.** The implementing agent deploys to and checks the test stage itself. Browser checks and every other stage are manual checks for the owner (Requirement 11).

### Decisions carried forward from PLAN.md

| # | Decision | Requirement |
|---|----------|-------------|
| Q1 | jsDelivr at the exact version, with `integrity` and `crossorigin="anonymous"`; self-hosting stays the fallback | 1, 7 |
| Q2 | Four identical literal tags; the guard test requires them to match | 1, 5 |
| Q3 | Submit buttons disabled until ready, an SDK-missing message in each page's alert element, and `<noscript>`, on all four pages | 3, 4, 6 |
| Q4 | New `src/static/tests/external-scripts-pinned.jest.mjs` for `public/**/*.html`, host allowlist `cdn.jsdelivr.net` | 5 |
| Q5 | Browser checklist on test plus curl on beta and prod, recorded in `VERIFICATION.md`; write flows walked only when the bytes differ | 10, 11 |
| Q6 | No CSP in this spec; the upstream request is recorded in `0-0-8-upstream-alias-integration-report` | 12 |
| Q7 | Bump procedure documented here; monitoring of both CDN pins belongs to `0-0-8-prune-tests-and-ensure-automation` | 7, 12 |
| Q8 | 10.x migration, the copy-based login test, and the profile-page note are recorded outside this spec | 12 |
| Q9 | CSP follow-ups (upstream request and in-repo viewer-response function) are recorded outside this spec | 12 |
| D1 | Pin the version `@6` resolves to at implementation time (`6.3.22`, re-checked 2026-12-11) | 1 |
| D2 | Stay on the 6.x major line | 1, 5, 7 |
| D3 | `sha384`, with npm-tarball provenance in the procedure | 1, 7 |
| D4 | No upstream template or CloudFront distribution edit | 12 |
| D5 | No change to `apply-settings.js`, `settings-loader.js`, or `settings.json` | 12 |
| D6 | Lands on `dev` in the normal verify pass, before the profile-page item | 11 |
| D7 | No edit to `tests/helpers/load-page.mjs`; failure-path tests delete the mock global | 6, 12 |

### Additions beyond PLAN.md

Small refinements made while writing these requirements. Each is recorded so it can be struck.

- **The guard test also pins the Cognito SDK's major version to 6** and names the developer page in its failure message, the same way the Redoc test couples its major version to the generator (Requirement 5.7). This turns D2 into a check.
- **The guard test proves itself on fixtures.** It runs its checker against small inline HTML strings that must be rejected (`@6`, `@latest`, a missing hash, another host) as well as against the real files (Requirement 5.8).
- **The page tests go in one new file,** `src/static/tests/auth-pages-sdk-gate.jest.mjs` (Requirement 6.1). PLAN.md section 6 step 3 did not name it.
- **One message text for all four pages** (Requirement 4.2), and one `<noscript>` text.
- **The developer page is also listed in `docs/developer/README.md`,** like the Redoc page (Requirement 8.3).
- **An end-user troubleshooting entry** explains the new message, because `docs/end-user` is the user-facing guide (`AGENTS.md` section 9) (Requirement 8.4).
- **The browser baseline may be taken on beta.** See design.md, "Deviations from PLAN.md".

## Glossary

- **System**: This feature as a whole: the page edits, the new tests, the documentation and changelog entries, and the verification.
- **Static site package**: `application-infrastructure/src/static`, with its own `package.json`, Jest config (`testMatch: **/tests/**/*.jest.mjs`, jsdom), and `node_modules`.
- **Static tests**: the Jest suites in the Static site package. Baseline on 2026-12-11: 13 suites, 268 tests, all passing.
- **Auth pages**: `public/login/index.html`, `public/register/index.html`, `public/forgot-password/index.html`, and `public/profile/index.html` in the Static site package.
- **SDK**: the `amazon-cognito-identity-js` browser bundle `dist/amazon-cognito-identity.min.js`, which defines the global `AmazonCognitoIdentity`.
- **SDK tag**: the `<script src>` element on each Auth page that loads the SDK.
- **Pinned release**: `amazon-cognito-identity-js` `6.3.22`, served at `https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js` (112,313 bytes).
- **Integrity value**: `sha384-` followed by the base64 SHA-384 digest of the Pinned release's bytes.
- **Page script**: the inline IIFE on each Auth page that reads the Cognito IDs, creates the `CognitoUserPool`, and attaches the event handlers.
- **Submit buttons**: the `type="submit"` buttons of the Auth pages' forms: `#login-btn`; `#register-btn` and `#verify-btn`; `#reset-btn` and `#confirm-btn`; `#voucher-btn` and `#change-password-btn`. The `type="button"` controls and the buttons outside a form (resend, copy, regenerate, log out) are not Submit buttons.
- **Alert element**: the page-level `role="alert"` element each Page script already uses for errors: `#login-error`, `#register-error`, `#reset-error`, `#profile-error`.
- **SDK-missing message**: the static text the Page script writes into the Alert element when the SDK is not defined.
- **Guard test**: the new `src/static/tests/external-scripts-pinned.jest.mjs`.
- **Page tests**: the new `src/static/tests/auth-pages-sdk-gate.jest.mjs`.
- **Developer page**: the new `docs/developer/static-site-cdn-scripts.md`.
- **PostDeploy build**: the CodeBuild project that runs `buildspec-postdeploy.yml` after each stage's Deploy. Its `pre_build` runs the Static tests.
- **Test stage**: the `test` stage, served on the CloudFront domain in `.env` `CLOUDFRONT_DOMAIN`, with caching disabled.
- **Owner**: the repository owner, who runs browser checks, write actions on a stage, and every check on beta and prod.
- **Implementing agent**: the agent that executes `tasks.md`.

## Requirements

### Requirement 1: Pinned, integrity-protected SDK tag

**User Story:** As a user signing in, I want the page to run one reviewed copy of the Cognito SDK, so that a new release or a changed CDN file cannot run on the page where I type my password.

#### Acceptance Criteria

1. THE SDK tag on each Auth page SHALL load `https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js`.
2. THE SDK tag SHALL carry `integrity` set to the Integrity value and `crossorigin="anonymous"`.
3. THE four SDK tags SHALL be byte-identical literal text. No settings token SHALL appear in them.
4. THE Integrity value SHALL be recomputed at implementation time from the bytes jsDelivr serves for the Pinned release, and SHALL be accepted only if the same file inside the npm tarball for `6.3.22` is byte-identical and the tarball matches npm's published `dist.integrity`. At design time (2026-12-11) the value was `sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi`.
5. IF at implementation time `@6` no longer resolves to `6.3.22`, THEN THE Implementing agent SHALL pin the version `@6` resolves to (D1), recompute and provenance-check its hash as in criterion 4, and use that version everywhere this spec names `6.3.22`, recording the change in `VERIFICATION.md`. THE version SHALL stay on the 6.x line (D2).
6. THE SDK tag SHALL stay a classic `<script src>` with no `async`, `defer`, or `type="module"`, in the position set by 0-0-6: after the copyright script (and, on the profile page, the voucher placeholder script), before `password-validator.js` where that script is present, and before the Page script.

### Requirement 2: Pages keep their behavior once the SDK has loaded

**User Story:** As a user, I want the sign-in pages to work as they do today when the SDK loads, so that the hardening changes nothing I can see.

#### Acceptance Criteria

1. WHEN the SDK has loaded, every Auth page flow (register and confirm, resend code, sign in, forgot-password and confirm, profile load, change password, key regeneration, voucher redeem, log out) SHALL behave as before this change.
2. THE System SHALL NOT change the Auth pages' form fields, `name` attributes, form attributes (`method`, `action`, `novalidate`), error messages for SDK errors, redirects, or calls to the API.
3. THE System SHALL NOT change `public/js/password-validator.js`, so `assetVersion` in `settings.json` stays `0-0-6`.
4. THE existing code in each Page script that disables a Submit button during a request and enables it afterward SHALL stay unchanged.

### Requirement 3: Submit buttons stay disabled until the SDK is ready

**User Story:** As a user, I want a form's button to do nothing until the page can handle it, so that pressing it while the SDK is missing or still downloading never submits my email and password in the page address.

#### Acceptance Criteria

1. EACH Submit button SHALL have the `disabled` attribute in the page markup.
2. WHEN the Page script has created the `CognitoUserPool` and attached all of its event handlers, THE Page script SHALL set `disabled` to `false` on every Submit button on that page, as its last statement.
3. IF the Page script returns or throws before its last statement, THEN THE Submit buttons on that page SHALL stay disabled. This includes the profile page's existing early return when there is no current user, which redirects to `/login/`.
4. THE System SHALL NOT change the `type="button"` controls or the buttons outside a form.
5. THE comment at the enabling statement SHALL use `>!` notation and say that the buttons are enabled only after setup so the forms cannot submit without the SDK.

### Requirement 4: Visible message when the SDK is missing

**User Story:** As a user whose browser could not load the SDK (blocked CDN, integrity failure, network error), I want the page to tell me sign-in is unavailable, so that I am not left pressing a button that does nothing.

#### Acceptance Criteria

1. THE Page script SHALL begin, before it creates the `CognitoUserPool`, with a check `typeof AmazonCognitoIdentity === 'undefined'`. WHEN the check is true, THE Page script SHALL write the SDK-missing message into the page's Alert element with `textContent`, add the `visible` class, and return.
2. THE SDK-missing message SHALL be the same static text on all four pages: "This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page." IT SHALL NOT include any value from the browser, the URL, or an error object.
3. ON the profile page, WHEN the check is true, THE Page script SHALL also add the `hidden` class to `#loading`, SHALL leave `#profile-content` hidden, and SHALL NOT redirect.
4. THE SDK check and its comments SHALL NOT contain the text `amazon-cognito-identity`, because the test helper skips inline scripts that contain it (`load-page.mjs`, inline-script branch of `executePageScripts`).
5. EACH Auth page SHALL contain a `<noscript>` element, placed directly after the page's Alert element, holding `<p class="alert alert-warning">This page needs JavaScript to sign in, register, reset a password, or manage your account.</p>`.
6. THE comment at the check SHALL use `>!` notation and say that the SDK tag carries an integrity hash, so a refused or failed download leaves the global undefined and the page must stop with its buttons disabled.

### Requirement 5: Guard test for external scripts and stylesheets

**User Story:** As a maintainer, I want the build to fail when any static page loads an external script without an exact version and a hash, so that a floating tag cannot come back, including on pages added later.

#### Acceptance Criteria

1. THE System SHALL add `application-infrastructure/src/static/tests/external-scripts-pinned.jest.mjs`, collected by the Static site package's existing `testMatch`, so the PostDeploy build runs it in `pre_build`.
2. THE Guard test SHALL read every `.html` file under `src/static/public/`, recursively, as raw text. IT SHALL NOT read the network, start a child process, or depend on `load-page.mjs`.
3. THE Guard test SHALL find every `<script>` with a `src` attribute and every `<link>` whose `rel` contains `stylesheet`, `preload`, or `modulepreload`, and SHALL treat a `src` or `href` as external WHEN it starts with `http:`, `https:`, or `//`. Plain `<a href>` links SHALL be out of scope.
4. FOR each external tag, THE Guard test SHALL require: the scheme is `https:`; the host is in an allowlist that contains only `cdn.jsdelivr.net`; the path names a package at an exact `MAJOR.MINOR.PATCH` version (`/npm/<package>@<d>.<d>.<d>/<file>`, scoped package names allowed); `integrity` is a single `sha384-` value of 64 base64 characters or `sha512-` value of 86 base64 characters plus `==`; and `crossorigin` is `anonymous`.
5. THE Guard test SHALL require that all external tags naming the same package are byte-identical across all pages.
6. EACH failure message SHALL name the file, the offending tag, the rule broken, and `docs/developer/static-site-cdn-scripts.md`.
7. THE Guard test SHALL require that each Auth page has exactly one SDK tag, that no other page has one, and that its version's major is `6`. WHEN the major is anything else, THE failure message SHALL say that the Auth pages use the version 6 API and that a move to another major is a migration, and SHALL name the Developer page.
8. THE Guard test SHALL run its checker against inline fixture HTML and SHALL assert that it rejects: `@6`, `@latest`, a bare package path, `@6.3`, a range such as `@^6.3.22`, a missing `integrity`, a `sha256-` value, a missing or `use-credentials` `crossorigin`, another host, `http:`, and `//cdn.jsdelivr.net`; that it accepts the Pinned release tag; and that it ignores relative `src` values and `<a href>` links.
9. THE Guard test SHALL assert that the scan found at least one HTML file and at least four external tags, so it cannot pass on an empty or wrong directory.
10. THE Guard test SHALL use 2-space indentation, ESM imports from `@jest/globals`, a header comment with a `Validates:` line naming this spec's requirements, and JSDoc on each helper.

### Requirement 6: Page tests for the ready and SDK-missing paths

**User Story:** As a maintainer, I want tests that load the real pages and prove the buttons and the message behave as designed, so that a later edit cannot silently re-enable submission without the SDK.

#### Acceptance Criteria

1. THE System SHALL add `application-infrastructure/src/static/tests/auth-pages-sdk-gate.jest.mjs`, which loads each Auth page's real HTML with `loadPage` and runs it with `executePageScripts`.
2. FOR each Auth page, THE Page tests SHALL assert that every Submit button has the `disabled` attribute in the HTML returned by `loadPage`, before any script runs.
3. FOR each Auth page, WITH the Cognito mock installed, THE Page tests SHALL assert that after `executePageScripts` every Submit button has `disabled === false` and the Alert element does not hold the SDK-missing message. FOR the profile page, the mock SHALL return a current user with a valid session and `window.fetch` SHALL be stubbed, as `tests/profile/change-password.jest.mjs` does.
4. FOR each Auth page, WITH `window.AmazonCognitoIdentity` deleted before `executePageScripts`, THE Page tests SHALL assert that `executePageScripts` does not throw, the Alert element's text equals the SDK-missing message and has the `visible` class, and every Submit button is still disabled. FOR the profile page they SHALL also assert that `#loading` has the `hidden` class and `#profile-content` still has it.
5. FOR each Auth page, THE Page tests SHALL assert that the page contains a `<noscript>` element with the text from Requirement 4.5.
6. THE Page tests SHALL use Jest fake timers, SHALL restore timers and mocks, and SHALL delete `window.AmazonCognitoIdentity`, `window.PasswordValidator`, and `window.fetch` after each test. THEY SHALL NOT read the network or start a child process.
7. THE System SHALL NOT edit `tests/helpers/load-page.mjs` (D7).
8. WHEN `npm test` runs in the Static site package, ALL suites SHALL pass, including every existing suite. THE System SHALL NOT weaken or delete an existing assertion. IF an existing assertion fails only because it expects a Submit button to be enabled before the Page script runs, THEN THE Implementing agent MAY change that one assertion to the new expected state and SHALL record the change in `VERIFICATION.md`.

### Requirement 7: Developer documentation and bump procedure

**User Story:** As a developer, I want to know why the SDK is pinned and how to change the pin safely, so that the next version change is a reviewed commit and not a guess.

#### Acceptance Criteria

1. THE System SHALL add the Developer page, `docs/developer/static-site-cdn-scripts.md`, that explains:
   1. which pages load an external script, from where, and that the browser fetches it at view time;
   2. why the version is pinned and hashed, and the rules the Guard test enforces, including the host allowlist and how to add a host deliberately;
   3. the bump procedure: find the newest 6.x release, confirm the file exists on jsDelivr, compute the sha384 from the jsDelivr bytes, check provenance (the npm tarball matches npm's `dist.integrity` and its copy of the file is byte-identical), edit all four SDK tags in one commit, run the Static tests, then on the Test stage walk every auth flow, including the write flows (register and confirm, resend, sign in, forgot-password, change password, key regeneration, voucher redeem), because the bytes differ;
   4. that the major version is fixed to 6, that 10.x has a different API and no global-script bundle, and that a move to it is the migration item in `TODO.md`, not a bump;
   5. how to check a stage by hand with `curl`, and what to do when a page shows the SDK-missing message (integrity error, blocked CDN, CORS error);
   6. that self-hosting the file under `public/js/` is the fallback if jsDelivr becomes unreliable;
   7. that release monitoring for the pinned CDN scripts is owned by `0-0-8-prune-tests-and-ensure-automation`.
2. THE Developer page SHALL NOT describe CloudFront invalidation as something this application performs.
3. THE Developer page SHALL follow the Markdown documentation standards: one H1, no skipped heading level, a language on every code fence, and relative links.

### Requirement 8: Other documentation

**User Story:** As a reader of the architecture, developer, and user guides, I want them to describe the pinned SDK and the new message accurately, so that nothing points at the old behavior.

#### Acceptance Criteria

1. `ARCHITECTURE.md` SHALL describe the SDK, in the static site paragraph (line 885 on 2026-12-11, "loaded from CDN") and in the technology list (line 1027, "(CDN)"), as loaded from jsDelivr at a pinned version with a Subresource Integrity hash, matching the wording used for Redoc at line 1033.
2. `docs/developer/api-reference-page.md` SHALL link the Developer page from its Related section.
3. `docs/developer/README.md` SHALL list the Developer page in its Guides list, after the API reference page entry.
4. `docs/end-user/troubleshooting/README.md` SHALL gain an entry under Authentication Problems, with a matching Table of Contents line, that quotes the SDK-missing message and tells the user to check the network or content blocker and reload, without internal detail.
5. THE System SHALL NOT edit `docs/developer/testing.md` (owned by `0-0-8-prune-tests-and-ensure-automation`) or any other documentation.

### Requirement 9: Changelog

**User Story:** As a deployer, I want the change in the release notes, so that I know the sign-in pages changed and that I need to do nothing.

#### Acceptance Criteria

1. THE Implementing agent SHALL repeat the version lookup in `CHANGELOG.md` in the final task. WHEN the newest version heading is `## v0.0.8 (unreleased)`, THE entry SHALL go under it. IF the heading has a date, is missing, or there is more than one `(unreleased)` heading, THEN THE Implementing agent SHALL NOT write the entry, SHALL record why in `VERIFICATION.md`, and SHALL report it to the owner.
2. THE entry SHALL be under a `### Security` category, which SHALL be the first category in the section, and SHALL start with the component, `Static site (src/static)`.
3. THE entry SHALL say what changed for users, that it affects v0.0.3 through v0.0.7 (the `@6` tag was added on 2026-04-28 and first released in v0.0.3), and that no user or operator action is needed. IT SHALL contain no exploit detail.
4. THE entry SHALL end with `[Spec: 0-0-8-pin-auth-page-cdn-script](.kiro/specs/0-0-8-pin-auth-page-cdn-script/)`, and SHALL carry no issue link, because the issue has no GitHub number.
5. THE Implementing agent SHALL NOT change a dated section, the intro text under any heading (including the placeholder line under `## v0.0.8 (unreleased)`), or another spec's entry.

### Requirement 10: Verification record and manual checks

**User Story:** As the owner, I want one file that records what the agent proved and lists what I still need to check by hand, so that I can promote the change with confidence.

#### Acceptance Criteria

1. BEFORE editing any file, THE Implementing agent SHALL run the Static tests and record the suite and test counts in `VERIFICATION.md`.
2. THE Implementing agent SHALL see the Guard test and the Page tests fail against the unchanged pages before making the page edits, and SHALL record which tests failed.
3. THE Implementing agent SHALL create `VERIFICATION.md` in this spec directory with: the baseline and final local test results; the version, hash, and provenance check actually used; the Test stage results (Requirement 11); and the Owner's manual checks as unchecked boxes.
4. THE Owner's manual checks SHALL include, on the Test stage after the change: each Auth page opened with developer tools shows no integrity, CORS, or script error; `typeof AmazonCognitoIdentity` is `'object'`; every Submit button becomes enabled (on the profile page after sign-in); sign in, load the profile, and sign out work; Local Storage holds keys starting `CognitoIdentityServiceProvider.<clientId>.`; and with `cdn.jsdelivr.net` blocked, the SDK-missing message shows, the buttons stay disabled, and submitting the login form adds no query string to the URL.
5. THE Owner's manual checks SHALL include a baseline, taken before the change reaches the stage being checked: with `cdn.jsdelivr.net` blocked, record what the login form does on submit, using dummy values.
6. THE Owner's manual checks SHALL list the write flows (register and confirm, resend, forgot-password, change password, key regeneration, voucher redeem) as optional for this change, because the SDK bytes are unchanged (Decision Q5), and required for any later bump.
7. THE Owner's manual checks SHALL include, after each PostDeploy on `beta` and on `prod`, a `curl` of the four Auth pages that confirms the pinned tag with both attributes, and a note that beta and prod can serve the previous pages until the separate invalidation stack clears the cache.
8. A manual check that is not done SHALL NOT block completion of `tasks.md`.

### Requirement 11: Autonomous verification on the test stage

**User Story:** As the owner, I want the implementing agent to verify the change on the test stage without asking me, so the spec can run end to end unattended.

#### Acceptance Criteria

1. The implementing agent SHALL be allowed, without asking, to commit to `dev`, merge `dev` into `test`, and push `dev` and `test` to the `origin` remote, to start a deployment of the test stage.
2. The agent SHALL use the variables in the repository's git-ignored `.env` file (for example `PROFILE`, `REGION`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`) to check resources and run tests, using read-only commands only: AWS CLI `describe-*`, `get-*`, and `list-*` calls, CloudWatch Logs reads, and HTTP GET, HEAD, or read-only MCP requests.
3. The agent SHALL be allowed to send requests to the test MCP endpoint (`MCP_ENDPOINT`) authenticated with `TEST_MCP_API_KEY`.
4. The agent SHALL NOT push to `beta`, `main`, or the `github` remote, force-push, rewrite published history, or run any AWS command that creates, changes, or deletes a resource.
5. The agent SHALL NOT write the value of `TEST_MCP_API_KEY` or any other `.env` value that is a secret into a file, commit, or log, and SHALL NOT print it to the console.
6. A check that needs a browser, a write action on a stage, or a stage other than test SHALL be written as a manual check for the owner in the spec's VERIFICATION.md and SHALL NOT block completion.

### Requirement 12: Scope boundaries

**User Story:** As a maintainer, I want the boundaries stated, so that follow-up work is not mistaken for work in this spec.

#### Acceptance Criteria

1. THE System SHALL NOT change `template.yml`, `template-openapi-spec.yml`, any buildspec, any IAM policy, the pipeline, the CloudFront distribution, or any upstream Atlantis template (D4).
2. THE System SHALL NOT add a Content-Security-Policy, a response headers policy, a CloudFront Function, or any other security header (Decision Q6).
3. THE System SHALL NOT change `postdeploy-scripts/apply-settings.js`, `postdeploy-scripts/settings-loader.js`, `src/static/settings.json`, `src/static/package.json`, `src/static/package-lock.json`, or `src/static/tests/helpers/load-page.mjs` (D5, D7), and SHALL add no dependency.
4. THE System SHALL NOT migrate to `amazon-cognito-identity-js` 10.x, self-host the SDK, or add it to any `package.json` (D2, Decision Q1).
5. THE System SHALL NOT change the Redoc pin, `resolve-and-render-spec.js`, or `tests/postdeploy-verify`.
6. THE System SHALL NOT edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, any other spec's files (including `0-0-8-lint-indent-and-code-style`, `0-0-8-prune-tests-and-ensure-automation`, and `0-0-8-upstream-alias-integration-report`), or `tests/login-unverified-tests.jest.mjs`. The follow-ups from Decisions Q7, Q8, and Q9 are recorded in those places by the owner (PLAN.md section 9.2) and are not tasks here.
7. THE System SHALL NOT add a post-deploy check of published static pages (PLAN.md section 7, "Note only").
