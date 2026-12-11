# Design Document

## Overview

This design pins the Cognito browser SDK on the four sign-in pages to one exact, integrity-checked file, and makes a page whose SDK did not load unable to submit its forms. The page edits are small: one tag, a `disabled` attribute on each submit button, a check at the top of each page script, one enabling line at the bottom, and a `<noscript>` note. Most of the work is the two new test files, the developer page, and the test-stage verification.

[requirements.md](requirements.md) says what must be true. [PLAN.md](PLAN.md) holds the probes, the review, and the locked decisions (Q1 to Q9, D1 to D7). This document says exactly what changes in each file, how it is verified, and in what order.

### Design principles

1. **A named release plus its hash.** Each page states one SDK version and the SHA-384 digest of its bytes. The browser refuses anything else, and a bump is a reviewed commit (Decisions Q1, Q2, D1, D3).
2. **Buttons open only when the page is ready.** Submit buttons are disabled in markup and enabled by the page script's last statement. Any path that does not reach the end, including a refused SDK, leaves them disabled (Decision Q3).
3. **Fail visibly.** A page with no SDK says so in the alert element it already has.
4. **The tests run where builds run, without a network.** Both new files live in `src/static/tests`, which the PostDeploy build runs in `pre_build` before any static file is synced. A CDN outage cannot fail a build.
5. **Change nothing else.** No template, CloudFront, IAM, buildspec, settings, helper, or dependency change (D4, D5, D7).

### What is not designed here

Content-Security-Policy and other security headers (Decision Q6, follow-ups in PLAN.md section 9.2), the 10.x migration (D2), self-hosting, release monitoring for CDN pins (Decision Q7, owned by `0-0-8-prune-tests-and-ensure-automation`), the copy-based `login-unverified-tests.jest.mjs` (Decision Q8 b), and lint for `src/static` (owned by `0-0-8-prune-tests-and-ensure-automation` per the lint spec's D3 and D9).

### Re-check at design time (2026-12-11, public read-only HTTP)

| Check | Result |
|-------|--------|
| `data.jsdelivr.com/v1/packages/npm/amazon-cognito-identity-js/resolved?specifier=6` | `6.3.22` |
| `@6` file compared with `@6.3.22` file (`cmp`) | Identical, 112,313 bytes. Both responses: `x-jsd-version: 6.3.22`, `access-control-allow-origin: *` |
| Cache headers | `@6`: `public, max-age=604800, s-maxage=43200`. `@6.3.22`: `public, max-age=31536000, s-maxage=31536000, immutable` |
| `openssl dgst -sha384 -binary exact.js \| openssl base64 -A` | `SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi` (unchanged from PLAN.md) |
| npm tarball `amazon-cognito-identity-js-6.3.22.tgz`, sha512 | Matches npm `dist.integrity` `sha512-FcBgh4QS…J2Qiw==` |
| Tarball `package/dist/amazon-cognito-identity.min.js` compared with the jsDelivr file | Byte-identical |
| npm dist-tags | `latest` is `10.0.0`, `stable-5` is `6.3.22`. `6.3.22` is not deprecated |
| `src/static` tests on `dev` at `f7a8e31` | 13 suites, 268 tests, all passing (3 s) |
| Test pipeline (read-only `get-pipeline`, `list-pipeline-executions`) | Type V2, execution mode `SUPERSEDED`. Stages Source, Build, Deploy, PostDeploy. PostDeploy project `prod63k-atlantis-mcp-test-PostDeploy`, logs in `/aws/codebuild/prod63k-atlantis-mcp-test-PostDeploy`. The last six runs took 6 to 10 minutes |
| Test CloudFront distribution (checked by the owner on 2026-12-10) | Only the `IndexRewrite` viewer-request function, no response headers policy |

## Architecture

### Page load after the change

```mermaid
sequenceDiagram
    participant B as Browser
    participant CF as CloudFront + S3 (static site)
    participant J as cdn.jsdelivr.net
    B->>CF: GET /login/
    CF-->>B: HTML (Submit buttons rendered disabled)
    B->>J: GET amazon-cognito-identity-js@6.3.22/... (crossorigin=anonymous)
    alt bytes match integrity
        J-->>B: 112,313 bytes, ACAO *
        B->>B: SDK defines AmazonCognitoIdentity
        B->>B: Page script creates pool, attaches handlers, enables buttons
    else refused, blocked, or failed
        B->>B: SDK script not executed
        B->>B: Page script sees typeof AmazonCognitoIdentity === 'undefined'
        B->>B: Writes the SDK-missing message, returns; buttons stay disabled
    end
```

A classic `<script src>` blocks the parser, so the page script always runs after the SDK tag has either executed or failed. The form markup is already visible during the download, which is why the buttons must start disabled: before this change a press during a slow download submitted the form natively.

### Submit button states

| Situation | Before | After |
|-----------|--------|-------|
| SDK still downloading | Enabled; a press submits natively | Disabled |
| SDK loaded, page script finished | Enabled | Enabled by the last statement |
| SDK refused or missing | Enabled; page script threw at `CognitoUserPool`, a press submits natively | Disabled, message shown |
| Page script throws for another reason | Enabled | Disabled (risk accepted in PLAN.md section 8; covered by tests) |
| Profile page, no current user | Redirect to `/login/` | Redirect to `/login/`; buttons stay disabled until the redirect completes |

## Components and Interfaces

The components are the four page files, two new test files, and the documentation. The only interfaces are the global `AmazonCognitoIdentity` that the SDK defines and the page scripts read, the element ids the tests use, and the `loadPage`, `setupCognitoMock`, and `executePageScripts` helpers, which do not change.

All paths are relative to the repository root. `STATIC` means `application-infrastructure/src/static`. Line numbers were read on 2026-12-11 at `f7a8e31`; find each edit by its text.

### 1. SDK tag (Requirement 1)

On each Auth page, replace the existing tag:

```html
<script src="https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6/dist/amazon-cognito-identity.min.js"></script>
```

with this exact line, identical on all four pages:

```html
<script src="https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js" integrity="sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi" crossorigin="anonymous"></script>
```

| Page | Line | Neighbours (unchanged) |
|------|------|------------------------|
| `STATIC/public/login/index.html` | 55 | copyright script before; page script after |
| `STATIC/public/register/index.html` | 113 | copyright script before; `password-validator.js` after |
| `STATIC/public/forgot-password/index.html` | 99 | copyright script before; `password-validator.js` after |
| `STATIC/public/profile/index.html` | 155 | voucher placeholder script before; `password-validator.js` after |

The implementation recomputes the hash first (V-A 1). If `@6` has moved past `6.3.22` by then, the version and hash in this line change to the recomputed values (Requirement 1.5) and every other mention of `6.3.22` in the new files follows.

### 2. Submit buttons in markup (Requirement 3.1)

Add the boolean attribute `disabled` to each Submit button. Nothing else on the element changes.

| Page | Line | Element after the edit |
|------|------|------------------------|
| login | 37 | `<button type="submit" class="btn" id="login-btn" disabled>Log In</button>` |
| register | 46 | `<button type="submit" class="btn" id="register-btn" disabled>Register</button>` |
| register | 72 | `<button type="submit" class="btn" id="verify-btn" disabled>Verify Email</button>` |
| forgot-password | 33 | `<button type="submit" class="btn" id="reset-btn" disabled>Send Reset Code</button>` |
| forgot-password | 70 | `<button type="submit" class="btn" id="confirm-btn" disabled>Reset Password</button>` |
| profile | 95 | `<button type="submit" class="btn" id="voucher-btn" disabled>Redeem</button>` |
| profile | 129 | `<button id="change-password-btn" type="submit" class="btn" disabled>Change password</button>` |

`STATIC/public/css/index.css:345-347` already styles `.btn:disabled`. The resend, copy, regenerate, and log-out buttons are not changed (Requirement 3.4).

### 3. `<noscript>` note (Requirement 4.5)

Insert directly after each page's Alert element (`login:24`, `register:25`, `forgot-password:25`, `profile:32`), at the same indentation as the Alert element:

```html
<noscript><p class="alert alert-warning">This page needs JavaScript to sign in, register, reset a password, or manage your account.</p></noscript>
```

`.alert-warning` sets `display: block` (`index.css`), so the note shows without the `visible` class. The text contains no `<script`, so `executePageScripts` (pattern `/<script([^>]*)>…<\/script>/gi`) does not see it.

### 4. Page script: SDK check and enabling statement (Requirements 3.2, 3.5, 4.1 to 4.4, 4.6)

Each Page script keeps its existing `var` style and 2-space indentation. Two edits per page.

**4.1 Check, inserted directly after `'use strict';`** (before `USER_POOL_ID`). The login version:

```javascript
  // >! The SDK tag above carries an integrity hash. If the browser refused the file,
  // >! or could not download it, the SDK global is undefined. Stop here: the submit
  // >! buttons stay disabled (set in markup), so no form can submit without the SDK.
  if (typeof AmazonCognitoIdentity === 'undefined') {
    var sdkAlert = document.getElementById('login-error');
    sdkAlert.textContent = 'This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page.';
    sdkAlert.classList.add('visible');
    return;
  }
```

| Page | Alert element id | Extra statement inside the `if` block, before `return` |
|------|------------------|---------------------------------------------------------|
| login | `login-error` | none |
| register | `register-error` | none |
| forgot-password | `reset-error` | none |
| profile | `profile-error` | `document.getElementById('loading').classList.add('hidden');` |

Notes:

- `typeof` on an undeclared global returns `'undefined'` without a `ReferenceError`, in browsers and in the `new Function` that `executePageScripts` uses.
- The block and its comments name the global `AmazonCognitoIdentity` but never the hyphenated package name, so `executePageScripts` still runs the script (`load-page.mjs`, `content.includes('amazon-cognito-identity')`).
- `sdkAlert` is a new name in each IIFE; none of the four scripts uses it today.
- The message is written with `textContent` and is a literal, so no outside value reaches the DOM.
- On the profile page, `#profile-content` keeps its `hidden` class and `getCurrentUser` is never called, so there is no redirect.

**4.2 Enabling statement, added as the last statement inside the IIFE** (directly before `})();`):

```javascript
  // >! Enable the submit buttons only now that the pool exists and every handler is
  // >! attached. Until this line runs, a press cannot submit the form natively.
  loginBtn.disabled = false;
```

| Page | Last statements (variables already declared in the IIFE) |
|------|-----------------------------------------------------------|
| login | `loginBtn.disabled = false;` (`loginBtn`, line 68) |
| register | `registerBtn.disabled = false;` and `verifyBtn.disabled = false;` (lines 146-147). Placed after the `?verify=` block, which only switches steps and schedules timers |
| forgot-password | `resetBtn.disabled = false;` and `confirmBtn.disabled = false;` (lines 132, 140) |
| profile | `voucherBtn.disabled = false;` and `changePasswordBtn.disabled = false;` (lines 428, 485). Placed after the log-out handler |

On the profile page the existing early `return` when `getCurrentUser()` returns nothing (lines 303-307) skips this statement, which is intended (Requirement 3.3). The `getSession` callback's redirect on an invalid session does not return from the IIFE, so the handlers and the enabling statement still run, as the handlers do today.

### 5. Guard test (Requirement 5)

File: `STATIC/tests/external-scripts-pinned.jest.mjs`. It parses raw text with small regular expressions and needs no DOM, so it declares `@jest-environment node` (bundled with Jest; no new dependency).

#### Rules

| Rule | Check | Failure text (prefix) |
|------|-------|-----------------------|
| R1 scheme | URL starts with `https://` (rejects `http:` and protocol-relative `//`) | `must use https://` |
| R2 host | `new URL(url).host` is in `ALLOWED_HOSTS = ['cdn.jsdelivr.net']` | `host is not in the allowlist` |
| R3 exact version | pathname matches `^/npm/((?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*)@(\d+)\.(\d+)\.(\d+)/[^?#]+$` and the URL has no query or fragment | `must name an exact MAJOR.MINOR.PATCH version` |
| R4 integrity | `integrity` matches `^(?:sha384-[A-Za-z0-9+/]{64}\|sha512-[A-Za-z0-9+/]{86}==)$` | `needs a single sha384 or sha512 integrity value` |
| R5 CORS | `crossorigin` is exactly `anonymous` | `needs crossorigin="anonymous"` |
| R6 identical | all external tags with the same package name are the same text, across every page | `differs from the tag in <file>` |
| R7 SDK placement | each Auth page has exactly one `amazon-cognito-identity-js` tag; no other page has one | `must load the Cognito SDK exactly once` / `must not load the Cognito SDK` |
| R8 SDK major | the SDK tag's major is `6` | `The auth pages use the amazon-cognito-identity-js version 6 API (CognitoUserPool, CognitoUser). A different major version is a migration, not a bump.` |

Every failure line has the form `<path relative to public/>: <rule text>\n  tag: <tag>\n  see docs/developer/static-site-cdn-scripts.md` (Requirement 5.6). Failures are collected into an array and asserted with `expect(failures).toEqual([])`, so one run lists every problem.

#### Skeleton

```javascript
/** @jest-environment node */

/**
 * Guard test: every external script and stylesheet on the static site is pinned.
 *
 * Validates: 0-0-8-pin-auth-page-cdn-script Requirements 5.1 to 5.10
 *
 * Scans every .html file under public/ as raw text (no network, no child process)
 * and requires each external <script src> and <link rel="stylesheet|preload|modulepreload">
 * to use an allowlisted host, an exact version, an integrity hash, and
 * crossorigin="anonymous". See docs/developer/static-site-cdn-scripts.md.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { join, resolve } from 'path';

const PUBLIC_DIR = resolve(import.meta.dirname, '../public');
const DOC_PATH = 'docs/developer/static-site-cdn-scripts.md';
const ALLOWED_HOSTS = ['cdn.jsdelivr.net'];
const LINK_RELS = ['stylesheet', 'preload', 'modulepreload'];
const SDK_PACKAGE = 'amazon-cognito-identity-js';
const SDK_MAJOR = '6';
const AUTH_PAGES = [
  'login/index.html',
  'register/index.html',
  'forgot-password/index.html',
  'profile/index.html'
];

// >! Linear-time patterns only (no nested quantifiers) to avoid ReDoS on page text.
const TAG_PATTERN = /<(script|link)\b[^>]*>/gi;
const ATTRIBUTE_PATTERN = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const JSDELIVR_NPM_PATH = /^\/npm\/((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d+)\.(\d+)\.(\d+)\/[^?#]+$/;
const INTEGRITY_PATTERN = /^(?:sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/;
const EXTERNAL_URL = /^(?:https?:)?\/\//i;

/** JSDoc: parseAttributes(tagText) -> Object.<string, string> (names lower-cased, value '' when bare) */
/** JSDoc: findExternalTags(html, file) -> Array.<{file, tag, url, attributes}> */
/** JSDoc: packageOf(url) -> {name, major, version}|null (null unless R1 to R3 pass) */
/** JSDoc: checkTag(entry) -> Array.<string> (failure lines for R1 to R5; empty when the tag passes) */
/** JSDoc: listHtmlFiles(dir) -> Array.<string> (readdirSync(dir, { recursive: true }), .html only, sorted) */
/** JSDoc: formatFailure(file, tag, ruleText) -> string */

describe('external script checker (fixtures)', () => {
  // it.each over REJECTED fixtures: each yields at least one failure from checkTag.
  // it.each over ACCEPTED fixtures: the pinned SDK tag yields none.
  // it.each over IGNORED fixtures: findExternalTags returns [].
});

describe('static pages under public/', () => {
  // scan sanity: at least one file, at least four external tags (R9 / Requirement 5.9)
  // every external tag passes R1 to R5
  // tags for the same package are identical (R6)
  // Cognito SDK placement and major version (R7, R8)
});
```

`findExternalTags` keeps a `<script>` only when it has a `src` attribute, and a `<link>` only when its `rel` (split on whitespace, lower-cased) includes a value in `LINK_RELS`; the URL is `src` or `href`. It keeps the tag only when the URL matches `EXTERNAL_URL`.

#### Fixtures (Requirement 5.8)

Built from one template, `<script src="URL" integrity="HASH" crossorigin="anonymous"></script>`, with `PINNED` the real SDK URL and `HASH` the real integrity value.

| Kind | Fixture | Expected |
|------|---------|----------|
| Rejected | URL `…/amazon-cognito-identity-js@6/dist/…` | R3 |
| Rejected | URL `…@latest/dist/…` | R3 |
| Rejected | URL `https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js` (bare) | R3 |
| Rejected | URL `…@6.3/dist/…` | R3 |
| Rejected | URL `…@^6.3.22/dist/…` | R3 |
| Rejected | `integrity` removed | R4 |
| Rejected | `integrity="sha256-…"` (44 base64 characters) | R4 |
| Rejected | `crossorigin` removed | R5 |
| Rejected | `crossorigin="use-credentials"` | R5 |
| Rejected | host `unpkg.com` with an exact version | R2 |
| Rejected | `http://cdn.jsdelivr.net/…@6.3.22/…` | R1 |
| Rejected | `//cdn.jsdelivr.net/…@6.3.22/…` | R1 |
| Rejected | `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pkg@1/x.css">` | R3, R4, R5 |
| Accepted | the exact tag from section 1 | no failure |
| Ignored | `<script src="/js/password-validator.js?v=0-0-6"></script>` | not external |
| Ignored | `<a href="https://github.com/63Klabs">` | not a script or link |
| Ignored | `<link rel="stylesheet" href="/css/index.css">` | not external |

#### Red check

Against the unchanged pages, the real-file tests fail: four tags break R3, R4, and R5, and R8 cannot read a major version from `@6`. The fixture tests pass, because they do not read the pages. After the page edits all pass.

### 6. Page tests (Requirement 6)

File: `STATIC/tests/auth-pages-sdk-gate.jest.mjs`, `@jest-environment jsdom`, imports `loadPage`, `setupCognitoMock`, and `executePageScripts` from `./helpers/load-page.mjs` (unchanged).

```javascript
const SDK_MISSING_MESSAGE = 'This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page.';
const NOSCRIPT_TEXT = 'This page needs JavaScript to sign in, register, reset a password, or manage your account.';

const PAGES = [
  { name: 'login', file: 'login/index.html', alertId: 'login-error', submitIds: ['login-btn'] },
  { name: 'register', file: 'register/index.html', alertId: 'register-error', submitIds: ['register-btn', 'verify-btn'] },
  { name: 'forgot-password', file: 'forgot-password/index.html', alertId: 'reset-error', submitIds: ['reset-btn', 'confirm-btn'] },
  { name: 'profile', file: 'profile/index.html', alertId: 'profile-error', submitIds: ['voucher-btn', 'change-password-btn'] }
];
```

Helpers (each with JSDoc):

- `pagePath(file)`: `resolve(import.meta.dirname, '../public', file)`.
- `renderBody(html)`: sets `document.body.innerHTML` to the `<body>` content, as the existing suites do.
- `parseMarkup(html)`: `new DOMParser().parseFromString(html, 'text/html')`, which runs no script.
- `installSignedInProfileMock()`: the same shape as `buildCognitoMock()` and `stubProfileFetch()` in `tests/profile/change-password.jest.mjs`: `getCurrentUser` returns a user whose `getSession` calls back with a valid session, and `window.fetch` resolves to a 200 profile response.

Tests, run with `describe.each(PAGES)`:

| Test | Setup | Assertions |
|------|-------|------------|
| buttons start disabled in markup | `parseMarkup(loadPage(path))` | each id in `submitIds` exists and `hasAttribute('disabled')` |
| noscript note present | same | one `noscript` element; its `textContent` contains `NOSCRIPT_TEXT`; its `previousElementSibling.id` is `alertId` |
| SDK loaded: buttons enabled | `setupCognitoMock()` (profile: `installSignedInProfileMock()`), `renderBody`, `executePageScripts`; then `await Promise.resolve()` | every submit button `disabled === false`; alert text is not `SDK_MISSING_MESSAGE` |
| SDK missing: message, buttons stay disabled | `delete window.AmazonCognitoIdentity`, `renderBody`, then `expect(() => executePageScripts(html, path)).not.toThrow()` | alert `textContent === SDK_MISSING_MESSAGE` and has class `visible`; every submit button `disabled === true`; profile only: `#loading` and `#profile-content` both have class `hidden` |

`beforeEach` calls `jest.useFakeTimers()`. `afterEach` calls `jest.useRealTimers()`, `jest.restoreAllMocks()`, clears `document.body`, and deletes `window.AmazonCognitoIdentity`, `window.PasswordValidator`, and `window.fetch` (Requirement 6.6).

Red check: against the unchanged pages, "buttons start disabled", "noscript note present", and "SDK missing" fail (the last one because the page script throws `AmazonCognitoIdentity is not defined`). "SDK loaded: buttons enabled" passes already, which shows the existing behavior is kept.

### 7. Documentation (Requirements 7 and 8)

#### 7.1 New developer page `docs/developer/static-site-cdn-scripts.md`

Modeled on `docs/developer/api-reference-page.md`. Sections, in order:

1. `# Static site CDN scripts` and **Overview**: the four Auth pages load the Cognito SDK from jsDelivr at view time; nothing in the build fetches it; the Redoc page is generated separately and covered by its own page (link). A topic table like the Redoc page's.
2. **Why the version is pinned**: the `@6` range, seven moves in a year with no deploy, the hash and `crossorigin="anonymous"`, and the disabled-until-ready buttons with the SDK-missing message.
3. **What the guard test enforces**: rules R1 to R8 in plain words, and how to add a host on purpose (edit `ALLOWED_HOSTS` in `external-scripts-pinned.jest.mjs` in the same reviewed change, with a reason).
4. **Change the pinned version** (numbered steps, each with commands):
   1. Find the newest 6.x: `curl -sS "https://data.jsdelivr.com/v1/packages/npm/amazon-cognito-identity-js/resolved?specifier=6"`.
   2. Confirm the file exists: `curl -sSI https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@<version>/dist/amazon-cognito-identity.min.js` returns 200 and `access-control-allow-origin: *`.
   3. Compute the hash from the CDN bytes: `curl -sS <url> -o sdk.js && openssl dgst -sha384 -binary sdk.js | openssl base64 -A`.
   4. Check provenance: `npm view amazon-cognito-identity-js@<version> dist.integrity dist.tarball`; download the tarball; `openssl dgst -sha512 -binary <tgz> | openssl base64 -A` must equal the part after `sha512-`; `tar -xzf <tgz> package/dist/amazon-cognito-identity.min.js` and `cmp` it with `sdk.js`. If any check fails, stop.
   5. Edit all four SDK tags in one commit; they must stay identical.
   6. Run the static tests: `cd application-infrastructure/src/static && timeout 300s npm test`.
   7. Deploy to `test` and, in a browser, walk every flow: register and confirm, resend code, sign in, forgot-password and confirm, profile load, change password, key regeneration, voucher redeem, log out. Watch the console for integrity, CORS, or script errors. Promote only after this passes.
5. **Major versions**: the pages use the version 6 API; 10.x replaces it and has no `dist/amazon-cognito-identity.min.js`; a move is the `TODO.md` migration item; the guard test fails on any major other than 6.
6. **Check a stage by hand**: the `curl … | grep -o '<script src="[^"]*amazon-cognito-identity-js[^"]*"[^>]*>'` command for each page, what a correct line looks like, and that a cached stage can serve the previous page for a while (cleared outside this application).
7. **If a page shows the SDK-missing message**: a table like the Redoc page's (integrity error, blocked request, CORS error, 404 at the pinned path) with cause and action. Self-hosting under `public/js/` is the documented fallback if jsDelivr becomes unreliable.
8. **Monitoring**: release and advisory monitoring for this pin and for Redoc is owned by `0-0-8-prune-tests-and-ensure-automation`.
9. **Related**: the four pages, both new test files, this spec, `api-reference-page.md`, `testing.md`.

No section describes CloudFront invalidation as something this application does (Requirement 7.2).

#### 7.2 Other documentation edits

| File | Edit |
|------|------|
| `ARCHITECTURE.md:885` | Replace "browser SDK loaded from CDN." with "browser SDK, loaded from jsDelivr at a pinned version with a Subresource Integrity hash. Their submit buttons stay disabled until the SDK has loaded (see [docs/developer/static-site-cdn-scripts.md](docs/developer/static-site-cdn-scripts.md))." Keep the sentence about `settings.json` |
| `ARCHITECTURE.md:1027` | `- **amazon-cognito-identity-js** — Browser SDK for static site authentication pages (loaded from jsDelivr at a pinned version with a Subresource Integrity hash)` |
| `docs/developer/api-reference-page.md`, Related | Add `- [Static site CDN scripts](static-site-cdn-scripts.md): the pinned Cognito SDK on the sign-in pages and the guard test for external scripts` |
| `docs/developer/README.md`, Guides | After the API reference page line: `- [Static site CDN scripts](static-site-cdn-scripts.md) - Why the sign-in pages pin the Cognito SDK, what the guard test enforces, and how to change the version` |
| `docs/end-user/troubleshooting/README.md` | New entry at the end of Authentication Problems (after "My tier changed when a promotion ended") and a matching Table of Contents line, text below |

End-user entry:

```markdown
### Problem: Sign-in page says it could not load a required script

**Symptoms:**

- The log in, register, forgot password, or profile page shows "This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page."
- The page's buttons can't be pressed

**Cause:**

The page uses a sign-in script that your browser downloads from `cdn.jsdelivr.net`. A content blocker, a network filter, or a lost connection can stop the download. Your browser also refuses the script if the file it receives is not the exact file the page expects.

**Solution:**

1. Check your network connection.
2. Allow `cdn.jsdelivr.net` for this site in your content blocker or network filter.
3. Reload the page.

If the message stays, [report an issue](#reporting-an-issue).

---
```

Table of Contents line: `  - [Sign-in page says it could not load a required script](#problem-sign-in-page-says-it-could-not-load-a-required-script)`.

### 8. Changelog (Requirement 9)

Under `## v0.0.8 (unreleased)`. If no `### Security` heading exists there, add it above every other category heading in that section; leave the placeholder line under the version heading as it is (changelog convention, rule 3). If `### Security` exists, append the entry to it.

```markdown
### Security

- **Static site (`src/static`): sign-in pages load one pinned, integrity-checked Cognito SDK** - The log in, register, forgot password, and profile pages loaded `amazon-cognito-identity-js` from jsDelivr with the version range `@6` and no integrity hash, so each new 6.x release ran on these pages without a deploy or review. They now load `6.3.22`, the same file `@6` served, with a Subresource Integrity hash, and the browser refuses any other file. Affects v0.0.3 through v0.0.7. No user or operator action is needed. [Spec: 0-0-8-pin-auth-page-cdn-script](.kiro/specs/0-0-8-pin-auth-page-cdn-script/)
  - The pages' submit buttons stay disabled until the SDK has loaded, and the page shows a message when it cannot load, so a form can no longer be sent without it.
  - New test `src/static/tests/external-scripts-pinned.jest.mjs` fails the PostDeploy build when a static page loads an external script or stylesheet from a host other than `cdn.jsdelivr.net`, or without an exact version, an integrity hash, and `crossorigin="anonymous"`.
  - New developer page `docs/developer/static-site-cdn-scripts.md` with the procedure for changing the pinned version.
```

If the version was changed under Requirement 1.5, the entry names that version. The spec link uses the root-relative form from the changelog convention.

## Data Models

No data model, stored data, or public API contract changes. The values this change introduces are page literals: the SDK URL and integrity value (section 1), the SDK-missing message (Requirement 4.2), and the `<noscript>` text (Requirement 4.5). Session storage stays the SDK's default same-origin `localStorage` under `CognitoIdentityServiceProvider.<clientId>.`.

## Correctness Properties

### Property 1: Pinned external scripts

Every external script or stylesheet under `public/` uses `https`, an allowlisted host, an exact version, a sha384 or sha512 integrity value, and `crossorigin="anonymous"`, and the tags for one package are identical. Checked by the guard test, rules R1 to R6.

**Validates: Requirements 1.1, 1.2, 1.3, 5.4, 5.5**

### Property 2: One SDK at major 6

Each Auth page loads the SDK exactly once, at major version 6, and no other page loads it. Checked by the guard test, rules R7 and R8.

**Validates: Requirements 1.5, 5.7**

### Property 3: Closed until ready

On every Auth page, every Submit button is disabled in markup and is enabled only by the page script's last statement. Checked by the page tests.

**Validates: Requirements 3.1, 3.2, 3.3, 6.2, 6.3**

### Property 4: Visible failure

On every Auth page, when `AmazonCognitoIdentity` is undefined, the page script does not throw, shows the SDK-missing message, and leaves every Submit button disabled. Checked by the page tests.

**Validates: Requirements 4.1, 4.2, 4.3, 6.4**

### Property 5: Unchanged when loaded

With the SDK present, every existing suite passes with no assertion changed (Requirement 6.8).

**Validates: Requirements 2.1, 2.4, 6.8**

## Testing Strategy

The verification design below has four parts: local tests (V-A), agent-run checks on the test stage (V-B), the owner's manual checks (V-C), and the git and deployment procedure that connects them (V-D).

### V-A: Local, before any push (Requirements 1.4, 6.8, 10.1, 10.2)

1. **Recompute and provenance-check the hash** in a temporary directory, then delete it. Commands as in section 7.1 step 4. Expected: `@6` resolves to `6.3.22`, the sha384 above, tarball match. Record the values in `VERIFICATION.md`.
2. **Baseline.** `cd STATIC && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`. Expected 13 suites, 268 tests. Record. If `node_modules` is missing, run `npm ci --include=dev` first (it changes no tracked file).
3. **Red.** Write both new test files, run each alone with the same command plus the file path, and confirm the failures listed in sections 5 and 6. Record them.
4. **Green.** Make the page edits. Run each new file, then the whole package. Expected: 15 suites, all passing, with no existing assertion changed (Requirement 6.8).
5. **Mutation spot checks, reverted after each:** remove `integrity` from one page's tag (guard fails R4 and R6); change one tag back to `@6` (R3, R6, R8); remove `disabled` from `#confirm-btn` (page test "buttons start disabled" fails for forgot-password); move a page's enabling line above its last handler, then restore. Run once more after restoring.

Before and after each run, check for stray Jest processes started by this work (`ps aux | grep -E "jest" | grep -v grep`). Processes from another agent's runs (for example the lint spec's `timeout 900s` runs) are not touched.

### V-B: Agent-run checks on the test stage (Requirement 11)

All commands run from the repository root, load `.env` in a subshell without tracing, and never print `TEST_MCP_API_KEY`:

```bash
# Load .env without echoing values. Never use `set -x` in these commands.
set -a; . ./.env; set +a
PIPELINE_NAME="${PIPELINE_ARN##*:}"
AWS_ARGS=(--profile "$PROFILE" --region "$REGION")
```

1. **Pipeline idle before the push.** `aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 1 "${AWS_ARGS[@]}" --query 'pipelineExecutionSummaries[0].[status,sourceRevisions[0].revisionId]' --output text`. The status must not be `InProgress` or `Stopping`. The pipeline runs in `SUPERSEDED` mode, so a push during another run (for example the lint spec's) would replace that run.
2. **After the push, wait for the run of the pushed commit.** Poll the same command every 60 seconds, for up to 30 minutes, until a summary whose `revisionId` equals the merged `test` commit shows `Succeeded` or `Failed`. Expected about 6 to 10 minutes. On `Failed`, read `get-pipeline-state` and the failing CodeBuild log (step 3), record the cause, and stop.
3. **PostDeploy log.** Find the newest stream in `/aws/codebuild/prod63k-atlantis-mcp-test-PostDeploy` (`aws logs describe-log-streams --order-by LastEventTime --descending --max-items 1`), then `aws logs filter-log-events` on that stream with `--filter-pattern '?external-scripts-pinned ?auth-pages-sdk-gate ?"Test Suites:" ?"Deployment complete"'`. Expected: `PASS` for both new files, the static package's `Test Suites:` line with no failures, and `[04-consolidate-and-deploy] INFO: Deployment complete`. Copy only these filtered lines into `VERIFICATION.md`.
4. **Served pages.** For each of `login`, `register`, `forgot-password`, `profile`:

   ```bash
   html="$(curl -sS --max-time 20 "https://${CLOUDFRONT_DOMAIN}/${page}/")"
   printf '%s' "$html" | grep -o '<script src="[^"]*amazon-cognito-identity-js[^"]*"[^>]*>'
   printf '%s' "$html" | grep -oE '<button[^>]*id="(login|register|verify|reset|confirm|voucher|change-password)-btn"[^>]*>'
   printf '%s' "$html" | grep -c '<noscript>'
   printf '%s' "$html" | grep -c '{{{settings\.' || true
   ```

   Expected: exactly one SDK line per page, equal to the tag in section 1; every listed button carries `disabled`; one `<noscript>`; zero unreplaced settings tokens. Also `curl -sSI` on `/login/` returns 200 with `content-type: text/html`.
5. **Served SDK matches the served hash.** Take the `src` and `integrity` from the served login page; `curl -sS "$src" | openssl dgst -sha384 -binary | openssl base64 -A` must equal the part after `sha384-`, and `curl -sSI "$src"` must show `access-control-allow-origin: *`. This is the closest an agent can get to the browser's integrity check.
6. **API still answers (read-only MCP).** One `tools/list` request to `MCP_ENDPOINT` with the key passed through a header file built by the shell builtin `printf`, so it is not in the process list or the output:

   ```bash
   curl -sS --max-time 20 -o /tmp/pin-cdn-mcp.json -w '%{http_code}\n' -X POST "$MCP_ENDPOINT" \
     -H 'Content-Type: application/json' -H 'Accept: application/json' \
     -H @<(printf 'X-API-Key: %s\n' "$TEST_MCP_API_KEY") \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
   python3 -c 'import json; print(len(json.load(open("/tmp/pin-cdn-mcp.json"))["result"]["tools"]))'
   rm -f /tmp/pin-cdn-mcp.json
   ```

   Expected: `200` and a tool count above zero. If the server answers `tools/list` with a protocol error instead, send `server/discover` the same way and record that. This check confirms the stage is healthy; this spec does not change the API.

### V-C: Owner's manual checks (Requirements 10.4 to 10.7, 11.6)

Written into `VERIFICATION.md` as unchecked boxes. None blocks completion.

````markdown
# Verification record: 0-0-8-pin-auth-page-cdn-script

## Pin used
- Version, sha384, provenance result, date checked

## Local tests
- Baseline: <suites>/<tests>
- Red: <failing tests per new file>
- Final: <suites>/<tests>
- Existing assertions changed under Requirement 6.8: none | <list>

## Test stage (agent-run)
- Commit on test, pipeline execution id, result, duration
- PostDeploy log lines
- Served tags per page, buttons, noscript, tokens
- Served SDK hash and CORS header
- MCP tools/list status and tool count

## Manual checks for the owner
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
````

### V-D: Git and deployment procedure (Requirement 11)

1. **Prerequisite.** The sibling spec `0-0-8-lint-indent-and-code-style` has finished, including its own test-stage run: all its tasks are checked in its `tasks.md`, its commits are on `dev`, and V-B 1 shows the pipeline idle. If not, finish the local work and stop before pushing, and report why.
2. **Bring `dev` up to date.** `git fetch origin`, then `git merge --ff-only origin/dev` on `dev`. If that fails, stop and report.
3. **Stage explicit paths only.** The four pages, the two new test files, the four documentation files and the new developer page, `ARCHITECTURE.md`, and this spec directory (`ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, `VERIFICATION.md`). Never `git add -A` or `git add .`. Do not stage `TODO.md`, other specs' files, `.env`, or files this work did not change; list them in `VERIFICATION.md` as left for the owner. `CHANGELOG.md` is staged only in the final task.
4. **Commit** on `dev` with a short message in the repository's style, for example `pin amazon-cognito-identity-js 6.3.22 with SRI on auth pages (0-0-8-pin-auth-page-cdn-script)`. Run `git diff --cached --stat` first and confirm the file list.
5. **Push and merge.** `git push origin dev`; `git switch test`; `git merge --ff-only origin/test`; `git merge --no-edit dev` (fast-forward when possible, a merge commit otherwise); `git push origin test`; `git switch dev`. On a conflict, `git merge --abort`, switch back to `dev`, record it, and stop. Never `--force`, never push to `beta`, `main`, or `github`.
6. **Record and finish.** After V-B, update `VERIFICATION.md`, do the changelog task, commit both on `dev`, and `git push origin dev`. Do not merge into `test` again for this commit: it changes only documentation, and a new test run is not needed. The next normal promotion carries it.

## Error Handling

Error handling and rollback of the change itself.

| Failure | Effect | Action |
|---------|--------|--------|
| Recomputed hash differs, or provenance fails | Cannot pin | Stop before editing the tags; record the values. Do not use either value |
| An existing suite fails after the page edits | Change is wrong | Fix the page edit. Only the case in Requirement 6.8 may change an existing assertion |
| Build or PostDeploy fails on test | Static files for that run are not synced (the guard and page tests run before the sync) | Record the log lines; fix on `dev`; push again |
| Served tag or hash check fails on test | Stage serves an unexpected page | Record; check that the run synced; do not promote |
| Rollback needed after promotion | Owner reverts the commit on `dev` and promotes; `aws s3 sync --delete` replaces the pages | Owner action |

## Security considerations

- **Integrity and provenance.** The hash binds the pages to one file, and the file is checked against the npm release, not only against the CDN (D3).
- **Fail closed.** A refused or missing SDK leaves every submit button disabled. Per the HTML standard, implicit submission (Enter in a field) does nothing when the form's default button is disabled, so the native GET that put form fields in the page address is closed during downloads and after failures.
- **Output encoding.** The message is a literal written with `textContent`.
- **No new trust.** The host allowlist has one entry; adding a host is a reviewed edit of the guard test.
- **Secrets.** The agent's MCP check passes `TEST_MCP_API_KEY` through a process-substitution header file built by a shell builtin, writes only the response body to a temporary file that it deletes, and never prints the key. `.env` is never staged.
- **Disclosure.** The spec directory is public. The changelog entry states impact and fix without exploit detail.
- **Out of scope by decision.** CSP and security headers (Decision Q6), with follow-ups recorded in PLAN.md section 9.2.

## Deviations from PLAN.md

| # | PLAN.md | This design | Reason |
|---|---------|-------------|--------|
| 1 | Section 6 step 5: take the blocked-CDN baseline "before the change, on test" | The owner may take it on any stage that still serves the old pages; beta does until promotion | The agent pushes to `test` unattended (Requirement 11), so the owner may not get a window on test before the change lands. Beta serves the same pre-change pages, and the check uses dummy values and only a GET of a static page |
| 2 | Section 6 step 5: "curl the four pages on beta and prod after each PostDeploy" as part of this spec's verification | Owner's manual check in `VERIFICATION.md` | Requirement 11.6: any check on a stage other than test is a manual check for the owner |
| 3 | Section 6 step 3 names no file for the failure-path and normal-path tests | One file, `auth-pages-sdk-gate.jest.mjs` | Keeps the four pages' gate behavior in one place; PLAN.md left it open |
| 4 | Section 6 step 4 lists the developer page, `api-reference-page.md`, and `ARCHITECTURE.md` | Also `docs/developer/README.md` and an end-user troubleshooting entry | `AGENTS.md` section 9 asks for developer and end-user docs; the Redoc page set the README precedent. Both are additions, not changes to a decision |

No locked decision was found that cannot be implemented as written.

## Requirement traceability

| Requirement | Design section | Verification |
|-------------|----------------|--------------|
| 1 Pinned tag | 1 | V-A 1, guard test, V-B 4, V-B 5 |
| 2 Behavior kept | 2, 4 (only additions) | Existing suites, V-C write flows |
| 3 Buttons disabled until ready | 2, 4.2 | Page tests, V-A 5, V-B 4, V-C |
| 4 SDK-missing message, noscript | 3, 4.1 | Page tests, V-C |
| 5 Guard test | 5 | Fixtures, red check, V-A 5, V-B 3 |
| 6 Page tests | 6 | Red check, V-A 4 |
| 7 Developer page | 7.1 | Markdown review task |
| 8 Other docs | 7.2 | Markdown review task |
| 9 Changelog | 8 | Final task checklist |
| 10 Verification record | V-A, V-C | `VERIFICATION.md` |
| 11 Autonomous test verification | V-B, V-D | `VERIFICATION.md` |
| 12 Scope | What is not designed here | `git diff --cached --stat` in V-D 3 |

## Implementation order

1. Recompute the hash and record the baseline (V-A 1, V-A 2).
2. Write the guard test and the page tests; see them fail (V-A 3).
3. Edit the four pages: tag, `disabled`, `<noscript>`, check, enabling line (sections 1 to 4).
4. Green and mutation checks (V-A 4, V-A 5).
5. Documentation (section 7) and a Markdown review.
6. Create `VERIFICATION.md` with local results and the manual checklist.
7. Commit, push `dev`, merge into `test`, push `test` (V-D 1 to 5).
8. Agent-run checks on test (V-B), recorded.
9. Changelog (section 8), then commit and push `dev` (V-D 6).
