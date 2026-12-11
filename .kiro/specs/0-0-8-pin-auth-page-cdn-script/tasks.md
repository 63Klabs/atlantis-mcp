# Implementation Plan: Pin the Cognito SDK on the sign-in pages

## Overview

This plan implements [design.md](design.md) so that the login, register, forgot-password, and profile pages load one exact, integrity-checked copy of `amazon-cognito-identity-js` and cannot submit a form without it:

- the pinned tag, `disabled` submit buttons, an SDK check, an enabling line, and a `<noscript>` note on the four pages
- two new Jest files in `src/static/tests`: the guard test and the page tests
- a new developer page, small edits to four other documents, and a changelog entry
- an unattended deployment to `test`, with read-only checks by the agent, and a manual checklist for the owner

It runs in five phases:

1. **Phase 1 (tasks 1 to 4):** baseline, tests first (red), page edits (green), and a diff review.
2. **Phase 2 (tasks 5 and 6):** documentation and `VERIFICATION.md`.
3. **Phase 3 (task 7):** commit on `dev`, merge into `test`, and push both to `origin`.
4. **Phase 4 (task 8):** read-only checks of the test stage, recorded in `VERIFICATION.md`.
5. **Phase 5 (task 9):** the changelog, and the final commit and push of `dev`.

Paths are relative to the repository root. `STATIC` means `application-infrastructure/src/static`. "Design" and "V-A" to "V-D" refer to sections of [design.md](design.md). Requirement numbers refer to [requirements.md](requirements.md). Line numbers were read on 2026-12-11 at `f7a8e31`; find each edit by its text.

### Prerequisites

- **Order.** This spec executes after `0-0-8-lint-indent-and-code-style`. Tasks 1 to 6 do not depend on it, because that spec writes nothing under `STATIC`. Task 7 (the push) requires that spec to be finished, including its own test-stage run (Design, V-D 1).
- **Tools.** Node 24 (`STATIC/.nvmrc`), `curl`, `openssl`, `tar`, `python3`, the AWS CLI with the `PROFILE` from `.env`, and network access to `cdn.jsdelivr.net`, `data.jsdelivr.com`, `registry.npmjs.org`, and the test stage.
- **Expected durations.** Local test runs take about 3 seconds. A test pipeline run took 6 to 10 minutes in its last six executions. The whole plan is about one to two hours of agent time, most of it waiting on the pipeline.

### How to run tests

Run tests with a timeout from `STATIC`, calling Jest directly. Never call `npm test` from inside a test. If `node_modules` is missing, run `npm ci --include=dev` there first.

```bash
cd application-infrastructure/src/static
timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/external-scripts-pinned.jest.mjs
timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/auth-pages-sdk-gate.jest.mjs
timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
```

Before and after each run, check for stray Jest processes started by this work (`ps aux | grep -E "jest" | grep -v grep`). If the count grows during your run, kill only the processes your run started and stop. Processes from another agent's runs are not touched.

### Rules for the whole plan

- Allowed without asking (Requirement 11): commit to `dev`, merge `dev` into `test`, push `dev` and `test` to `origin`; read-only AWS CLI `describe-*`, `get-*`, and `list-*` calls and CloudWatch Logs reads; HTTP GET and HEAD; read-only MCP requests to `MCP_ENDPOINT` with `TEST_MCP_API_KEY`.
- Not allowed: pushing to `beta`, `main`, or the `github` remote; force-pushing; rewriting published history; any AWS command that creates, changes, or deletes a resource; `git add -A` or `git add .`.
- Never print, log, commit, or write to a file the value of `TEST_MCP_API_KEY` or any other secret from `.env`. Load `.env` with `set -a; . ./.env; set +a` and never use `set -x`.
- Do not edit `ISSUE.md`, the decisions in `PLAN.md`, `TODO.md`, any other spec's files, `STATIC/tests/helpers/load-page.mjs`, `STATIC/tests/login-unverified-tests.jest.mjs`, `STATIC/package.json`, `STATIC/package-lock.json`, `STATIC/settings.json`, `STATIC/public/js/password-validator.js`, any `postdeploy-scripts` file, any buildspec, or any template (Requirement 12).
- New code uses 2-space indentation.
- A check that needs a browser, a write action on a stage, or a stage other than test goes into `VERIFICATION.md` as a manual check for the owner and does not block completion (Requirement 11.6).
- If a locked decision turns out to be impossible as written, take the option closest to PLAN.md, record it in `VERIFICATION.md` under "Deviations found during implementation", and continue.

## Tasks

- [x] 1. Prepare and record the baseline (Phase 1)
  - [x] 1.1 Record the starting state
    - Confirm the current branch is `dev` with `git branch --show-current`
    - Run `git status --short` and note every modified or untracked file that this work did not create (on 2026-12-11: `CHANGELOG.md`, `TODO.md`, two other specs' `ISSUE.md` files, and several untracked spec directories). These belong to the owner or to other specs and must not be staged, except `CHANGELOG.md` in task 9
    - Note whether `.kiro/specs/0-0-8-lint-indent-and-code-style/tasks.md` exists and has every task checked. This is informational now; task 7.1 enforces it
    - _Requirements: 11.1, 12.6_
  - [x] 1.2 Recompute and provenance-check the pin
    - In a temporary directory under `/tmp`, follow Design, V-A 1: resolve `@6` with `data.jsdelivr.com`, download the `@6` and exact files and `cmp` them, compute the sha384 of the exact file, download the npm tarball, confirm its sha512 equals npm's `dist.integrity`, extract `package/dist/amazon-cognito-identity.min.js`, and `cmp` it with the jsDelivr file. Delete the directory afterward
    - Expected: `6.3.22`, `sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi`, tarball match
    - If `@6` resolves to a newer 6.x, use that version and its recomputed hash everywhere this plan says `6.3.22` (Requirement 1.5). If a provenance check fails, do not edit the tags; record the values and stop
    - Keep the results for `VERIFICATION.md` (task 6)
    - _Requirements: 1.4, 1.5_
  - [x] 1.3 Run the baseline `src/static` tests
    - Run the whole `STATIC` package (command above) before editing any file
    - Expected: 13 suites, 268 tests, all passing. Record the counts. If anything fails before any edit, record the failure as pre-existing and continue
    - _Requirements: 10.1_

- [x] 2. Write the tests and see them fail (Phase 1, red)
  - [x] 2.1 Create the guard test `STATIC/tests/external-scripts-pinned.jest.mjs`
    - Follow Design, section 5: `@jest-environment node`, header comment with a `Validates:` line, ESM imports from `@jest/globals`, the constants and linear-time patterns from the skeleton, and JSDoc on every helper (`parseAttributes`, `findExternalTags`, `packageOf`, `checkTag`, `listHtmlFiles`, `formatFailure`)
    - Fixture tests: every row of the Design fixture table (rejected, accepted, ignored)
    - Real-file tests: scan sanity (at least one file and at least four external tags), rules R1 to R5 for every external tag, R6 identical tags per package, R7 SDK placement on exactly the four Auth pages, R8 SDK major `6` with the failure text from the Design rule table
    - Failure lines name the file, the tag, the rule, and `docs/developer/static-site-cdn-scripts.md`; collect them and assert `expect(failures).toEqual([])`
    - No network, no child process, no import of `load-page.mjs`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10_
  - [x] 2.2 Create the page tests `STATIC/tests/auth-pages-sdk-gate.jest.mjs`
    - Follow Design, section 6: `@jest-environment jsdom`, imports from `./helpers/load-page.mjs`, the `SDK_MISSING_MESSAGE`, `NOSCRIPT_TEXT`, and `PAGES` constants, and the helpers `pagePath`, `renderBody`, `parseMarkup`, and `installSignedInProfileMock` with JSDoc
    - `describe.each(PAGES)` with the four tests from the Design table: buttons start disabled in markup, noscript note present, SDK loaded (buttons enabled), SDK missing (message shown, buttons disabled, profile `#loading` and `#profile-content` hidden)
    - Fake timers in `beforeEach`; in `afterEach` restore timers and mocks, clear the body, and delete `window.AmazonCognitoIdentity`, `window.PasswordValidator`, and `window.fetch`
    - Do not edit `load-page.mjs`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7_
  - [x] 2.3 Run both new files against the unchanged pages
    - Run each file alone (commands above)
    - Expected for the guard test: fixture tests pass; real-file tests fail on R3, R4, R5, and R8 for the four `@6` tags (R6 and R7 pass, because the old tags are identical and on the right pages)
    - Expected for the page tests: "buttons start disabled", "noscript note present", and "SDK missing" fail on all four pages; "SDK loaded: buttons enabled" passes on all four
    - If a fixture test fails, or a result differs from these lists, fix the test before continuing
    - Record the failing test names for `VERIFICATION.md`
    - _Requirements: 10.2_

- [x] 3. Edit the four pages (Phase 1, green)
  - [x] 3.1 `STATIC/public/login/index.html`
    - Replace the SDK tag (line 55) with the exact tag from Design, section 1
    - Add `disabled` to `#login-btn` (line 37)
    - Insert the `<noscript>` note after `#login-error` (line 24), Design section 3
    - Insert the SDK check after `'use strict';` with alert id `login-error`, Design 4.1
    - Add `loginBtn.disabled = false;` with its `>!` comment as the last statement of the IIFE, Design 4.2
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 3.1, 3.2, 3.5, 4.1, 4.2, 4.4, 4.5, 4.6_
  - [x] 3.2 `STATIC/public/register/index.html`
    - Same edits: tag (line 113), `disabled` on `#register-btn` (line 46) and `#verify-btn` (line 72), `<noscript>` after `#register-error` (line 25), check with alert id `register-error`, and `registerBtn.disabled = false;` and `verifyBtn.disabled = false;` after the `?verify=` block as the last statements of the IIFE
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 3.1, 3.2, 3.5, 4.1, 4.2, 4.4, 4.5, 4.6_
  - [x] 3.3 `STATIC/public/forgot-password/index.html`
    - Same edits: tag (line 99), `disabled` on `#reset-btn` (line 33) and `#confirm-btn` (line 70), `<noscript>` after `#reset-error` (line 25), check with alert id `reset-error`, and `resetBtn.disabled = false;` and `confirmBtn.disabled = false;` as the last statements of the IIFE
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 3.1, 3.2, 3.5, 4.1, 4.2, 4.4, 4.5, 4.6_
  - [x] 3.4 `STATIC/public/profile/index.html`
    - Same edits: tag (line 155), `disabled` on `#voucher-btn` (line 95) and `#change-password-btn` (line 129), `<noscript>` after `#profile-error` (line 32), check with alert id `profile-error` plus `document.getElementById('loading').classList.add('hidden');` before its `return`, and `voucherBtn.disabled = false;` and `changePasswordBtn.disabled = false;` after the log-out handler as the last statements of the IIFE
    - Leave the early return at lines 303-307 unchanged
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 3.1, 3.2, 3.3, 3.5, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
  - [x] 3.5 Run the tests until green
    - Run each new file alone, then the whole `STATIC` package
    - Expected: 15 suites, all passing, and every existing suite passing with no assertion changed. If an existing assertion fails only because it expects a Submit button to be enabled before the page script runs, change that one assertion and record it for `VERIFICATION.md`; for any other failure, fix the page edit, not the test
    - _Requirements: 2.1, 2.4, 6.8_
  - [x] 3.6 Run the mutation spot checks
    - Follow Design, V-A 5, reverting each change right after its run: remove `integrity` from one tag; change one tag back to `@6`; remove `disabled` from `#confirm-btn`; move one page's enabling line above its last handler. Each must make a new test fail
    - Restore every file, confirm with `git diff` that only the intended edits remain, and run the whole package once more
    - _Requirements: 5.4, 5.5, 5.7, 6.2, 6.4_

- [x] 4. Checkpoint: review the code diff (Phase 1)
  - Run `git diff --stat` and `git diff` for the four pages. Each page shows only: the tag line, `disabled` on its Submit buttons, the `<noscript>` line, the SDK check block, and the enabling lines with their comment. No field, `name`, form attribute, message, redirect, or API call changed
  - Search the working tree, excluding `node_modules` and `.git`, for `amazon-cognito-identity-js@6/`. Outside `.kiro/specs/` and `docs/` there should be no hits
  - Confirm the four SDK tags are identical: `grep -h 'amazon-cognito-identity-js@' STATIC/public/*/index.html | sort -u` prints one line
  - Confirm no change to `load-page.mjs`, `password-validator.js`, `settings.json`, `package.json`, `package-lock.json`, any buildspec, or any template
  - Ensure all tests pass. If a question arises that the spec does not answer, choose the option closest to PLAN.md and record it
  - _Requirements: 1.3, 2.2, 2.3, 12.1, 12.3, 12.4, 12.5_

- [x] 5. Write the documentation (Phase 2)
  - [x] 5.1 Create `docs/developer/static-site-cdn-scripts.md`
    - Sections and commands as in Design, 7.1: Overview with topic table, why the version is pinned, what the guard test enforces (and how to add a host on purpose), the seven-step bump procedure with commands, major versions, checking a stage by hand, what to do when a page shows the SDK-missing message (including the self-hosting fallback), monitoring ownership, and Related links
    - Do not describe CloudFront invalidation as something this application performs
    - _Requirements: 7.1, 7.2, 7.3_
  - [x] 5.2 Link the developer page
    - Add the Related line to `docs/developer/api-reference-page.md` and the Guides line to `docs/developer/README.md` after the API reference page entry, with the text in Design, 7.2
    - _Requirements: 8.2, 8.3_
  - [x] 5.3 Update `ARCHITECTURE.md`
    - Replace the SDK wording at line 885 and line 1027 with the text in Design, 7.2. Keep the `settings.json` sentence at line 885
    - _Requirements: 8.1_
  - [x] 5.4 Add the end-user troubleshooting entry
    - In `docs/end-user/troubleshooting/README.md`, add the entry from Design, 7.2 at the end of Authentication Problems (after "My tier changed when a promotion ended", line 448) and the matching Table of Contents line after the "Your tier changed when a promotion ended" line
    - _Requirements: 8.4_
  - [x] 5.5 Review the Markdown
    - For every Markdown file changed in tasks 5.1 to 5.4: relative links and anchors resolve (check each target path exists and each `#anchor` matches a heading), every code fence has a language, one H1 per page, no skipped heading level
    - Confirm `docs/developer/testing.md` and other documentation are unchanged
    - _Requirements: 7.3, 8.5_

- [x] 6. Create `VERIFICATION.md` (Phase 2)
  - Create `.kiro/specs/0-0-8-pin-auth-page-cdn-script/VERIFICATION.md` from the template in Design, V-C
  - Fill in "Pin used" (task 1.2), "Local tests" (tasks 1.3, 2.3, 3.5, and any assertion changed under Requirement 6.8), and the list of uncommitted files left for the owner (task 1.1)
  - Leave "Test stage (agent-run)" for task 8. Write every manual check as an unchecked box, including the baseline note that beta serves the old pages until promotion (Design, "Deviations from PLAN.md", row 1)
  - Write no secret value into the file
  - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 11.5, 11.6_

- [ ] 7. Commit and deploy to the test stage (Phase 3)
  - [x] 7.1 Check the prerequisites for the push
    - `.kiro/specs/0-0-8-lint-indent-and-code-style/tasks.md` has every task checked and its commits are on `dev` (`git log --oneline origin/dev -20`)
    - Load `.env` (Design, V-B preamble) and confirm the test pipeline is idle: the newest execution is not `InProgress` or `Stopping` (Design, V-B 1). The pipeline runs in `SUPERSEDED` mode, so pushing during another run would replace it
    - If either check fails, record it in `VERIFICATION.md`, leave the local work uncommitted, and stop with a report. Do not wait in a loop for the other spec
    - _Requirements: 11.2, 11.4_
  - [x] 7.2 Commit on `dev`
    - `git fetch origin`, then `git merge --ff-only origin/dev`. If it fails, stop and report
    - Stage explicit paths only (Design, V-D 3): the four pages, `STATIC/tests/external-scripts-pinned.jest.mjs`, `STATIC/tests/auth-pages-sdk-gate.jest.mjs`, `docs/developer/static-site-cdn-scripts.md`, `docs/developer/api-reference-page.md`, `docs/developer/README.md`, `docs/end-user/troubleshooting/README.md`, `ARCHITECTURE.md`, and this spec directory's `ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, and `VERIFICATION.md`
    - Run `git diff --cached --stat` and confirm the list. Not staged: `CHANGELOG.md` (task 9), `TODO.md`, `.env`, other specs' files
    - Commit with a short message, for example `pin amazon-cognito-identity-js 6.3.22 with SRI on auth pages (0-0-8-pin-auth-page-cdn-script)`
    - _Requirements: 11.1, 11.5, 12.6_
  - [ ] 7.3 Push `dev`, merge into `test`, push `test`
    - `git push origin dev`; `git switch test`; `git merge --ff-only origin/test`; `git merge --no-edit dev`; `git push origin test`; `git switch dev`
    - On a merge conflict: `git merge --abort`, `git switch dev`, record it, and stop. Never force-push; never push to `beta`, `main`, or `github`
    - Record the commit SHA now at `origin/test`
    - _Requirements: 11.1, 11.4_

- [ ] 8. Verify on the test stage (Phase 4, agent-run, read-only)
  - [ ] 8.1 Wait for the pipeline run of the pushed commit
    - Poll `list-pipeline-executions` every 60 seconds, up to 30 minutes, until the execution whose source revision is the recorded SHA shows `Succeeded` or `Failed` (Design, V-B 2). Expect 6 to 10 minutes
    - On `Failed` or a timeout: read `get-pipeline-state` and the failing stage's CodeBuild log group (`/aws/codebuild/prod63k-atlantis-mcp-test-Build` or `-PostDeploy`), record the cause and the relevant log lines in `VERIFICATION.md`, and stop. Fixes go through `dev` and a new push (task 7)
    - _Requirements: 11.2_
  - [ ] 8.2 Read the PostDeploy log
    - Follow Design, V-B 3. Expected: `PASS` for `external-scripts-pinned.jest.mjs` and `auth-pages-sdk-gate.jest.mjs`, a `Test Suites:` line with no failures for the static package, and `Deployment complete`. Copy only the filtered lines
    - _Requirements: 5.1, 11.2_
  - [ ] 8.3 Check the served pages
    - Follow Design, V-B 4 against `https://${CLOUDFRONT_DOMAIN}` for `login`, `register`, `forgot-password`, and `profile`: one SDK line per page equal to the pinned tag, every Submit button carries `disabled`, one `<noscript>`, zero unreplaced `{{{settings.` tokens, and `/login/` returns 200 `text/html`
    - _Requirements: 1.1, 1.2, 3.1, 4.5, 11.2_
  - [ ] 8.4 Check the served SDK against the served hash
    - Follow Design, V-B 5: the sha384 of the file at the served `src` equals the served `integrity`, and the response has `access-control-allow-origin: *`
    - _Requirements: 1.2, 1.4, 11.2_
  - [ ] 8.5 Check that the API still answers
    - Follow Design, V-B 6: one `tools/list` request to `MCP_ENDPOINT` with `TEST_MCP_API_KEY` passed through a `printf` header file, expected `200` and a tool count above zero; fall back to `server/discover` if `tools/list` returns a protocol error. Delete the temporary response file. Print only the status and the count
    - _Requirements: 11.3, 11.5_
  - [ ] 8.6 Record the results
    - Fill in "Test stage (agent-run)" in `VERIFICATION.md`: commit SHA, pipeline execution id, result, duration, the PostDeploy lines, the served-page results, the SDK hash result, and the MCP status and count. No secret values
    - Leave every browser, write-flow, beta, and prod check as an unchecked box for the owner
    - _Requirements: 10.3, 11.5, 11.6_

- [ ] 9. Update the changelog and finish (Phase 5, final task)
  - [ ] 9.1 Add the changelog entry
    - Repeat the version lookup in `CHANGELOG.md` now. If the newest version heading is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading, continue. Otherwise do not write the entry; record why in `VERIFICATION.md` and report it
    - Add the entry from Design, section 8 under `### Security`, which must be the first category in the v0.0.8 section: create the heading above any existing category heading, or append to it if it exists. Use the recomputed version if task 1.2 changed it
    - Do not change a dated section, the intro text or placeholder line under any version heading, or another spec's entry
    - Check against the changelog convention's "Before finishing" list: entry starts with its component, separator is ` - `, the spec link is at the end of the first line and points to an existing directory, no issue link, no exploit detail
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 9.2 Commit and push `dev`
    - Stage `CHANGELOG.md` and `.kiro/specs/0-0-8-pin-auth-page-cdn-script/VERIFICATION.md` by path; `git diff --cached` must show only this spec's changelog entry (plus the `## v0.0.8 (unreleased)` heading if it was still uncommitted) and the verification record
    - Commit, then `git push origin dev`. Do not merge into `test` again for this documentation-only commit (Design, V-D 6)
    - _Requirements: 11.1, 11.4, 11.5_
  - [ ] 9.3 Report
    - Report to the owner: the files changed, the local and test-stage results, any deviation recorded during implementation, the uncommitted files left untouched (task 1.1), and the manual checks waiting in `VERIFICATION.md` (browser checklist on test, optional write flows, baseline, beta and prod `curl` checks)
    - Remind the owner of the follow-ups recorded outside this spec (PLAN.md section 9.2): the 10.x migration and CSP lines in `TODO.md`, the prune-tests items, and the upstream report finding
    - _Requirements: 10.8, 11.6_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3"] },
    { "id": 3, "tasks": ["3.1", "3.2", "3.3", "3.4"] },
    { "id": 4, "tasks": ["3.5"] },
    { "id": 5, "tasks": ["3.6"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5.1", "5.3", "5.4"] },
    { "id": 8, "tasks": ["5.2"] },
    { "id": 9, "tasks": ["5.5"] },
    { "id": 10, "tasks": ["6"] },
    { "id": 11, "tasks": ["7.1"] },
    { "id": 12, "tasks": ["7.2"] },
    { "id": 13, "tasks": ["7.3"] },
    { "id": 14, "tasks": ["8.1"] },
    { "id": 15, "tasks": ["8.2", "8.3", "8.4", "8.5"] },
    { "id": 16, "tasks": ["8.6"] },
    { "id": 17, "tasks": ["9.1"] },
    { "id": 18, "tasks": ["9.2"] },
    { "id": 19, "tasks": ["9.3"] }
  ]
}
```

Task 1.2 gates task 3: if the pin moved or provenance failed, the page edits use the recomputed values or do not happen. Task 4 is a gate for Phase 2. Task 7.1 is a hard gate: no commit or push happens until the lint spec is finished and the pipeline is idle. Task 8.1 gates the rest of task 8: on a failed run, the remaining checks are not made.

## Notes

- The SDK bytes do not change (`@6` already serves `6.3.22`), so the agent-run checks plus the owner's reduced browser checklist are enough for this change (Decision Q5). Any later bump to different bytes walks every auth flow (developer page, step 7).
- jsdom does not enforce `integrity`. Task 8.4 compares the served hash with the served file, which is the closest automated substitute; only a browser enforces it (owner's checklist).
- Risk: a page script that throws for a reason unrelated to the SDK leaves its buttons disabled. The page tests cover the normal and SDK-missing paths on every page, and the owner's checklist confirms every button enables on test.
- Risk: the lint spec, prune-tests, or the profile-page item may touch nearby files later. This spec edits only the four pages, two new test files, and documentation; `load-page.mjs` is untouched (D7), and the new tests are already 2-space indented for the later `src/static` lint.
- The working tree had uncommitted owner edits when this plan was written (`CHANGELOG.md` heading, `TODO.md` follow-ups from PLAN.md section 9.2, two other specs' `ISSUE.md` files). They are not staged by this plan, except the `CHANGELOG.md` heading if it is still uncommitted in task 9.2.
