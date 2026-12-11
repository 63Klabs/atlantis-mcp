# Implementation Plan: Lint, Indentation, and Code Style

## Overview

This plan implements [design.md](design.md) so that `npm run lint` passes in all 8 Lambda packages and runs before the tests in the Build stage:

- a recorded baseline of test counts, lint counts, and md5 sums (D2)
- five commits on `dev`: indent-only, other auto-fixes, configs and hand fixes, guardrails and docs, and the changelog record (D5)
- a fast-forward of `test` to deploy the test stage, and read-only checks there (Requirements 13 and 14)

Paths are relative to the repository root. "Components", "L1" to "L7", "P0", and "V1" to "V6" refer to sections of [design.md](design.md). Requirement numbers refer to [requirements.md](requirements.md). PLAN.md decisions are D1 to D10.

### Rules for the implementing agent

- Work unattended. Requirement 13 allows, without asking: commits to `dev`, `git push origin dev`, fast-forwarding `test` from `dev` and pushing it to `origin`, read-only AWS calls with the `.env` profile, and MCP requests to the test endpoint with `TEST_MCP_API_KEY`.
- Never push to `beta`, `main`, or the `github` remote. Never force-push, amend, rebase, or squash a commit that this spec made. Run no AWS command that creates, changes, or deletes a resource.
- Load `.env` with `set -a; . ./.env; set +a` inside each shell. Never print, log, commit, or write `TEST_MCP_API_KEY` (no `cat .env`, `env`, `printenv`, `set -x`, or `curl -v`). Use the `mcp_call` helper in design.md.
- Stage every commit by explicit path. The working tree holds uncommitted owner edits to `CHANGELOG.md`, `TODO.md`, and other spec directories; none of them goes into Commits 1 to 4.
- Run test suites with `timeout`, from a shell, using `NODE_ENV=test npm test` in the package directory. Check `ps aux | grep jest | grep -v grep` is empty before and after. Add no test.
- Do not edit `.kiro/specs/0-0-8-pin-auth-page-cdn-script/`, other spec directories, `TODO.md`, `.kiro/steering/`, `src/static`, `postdeploy-scripts`, `application-infrastructure/tests/`, `template.yml`, `buildspec-postdeploy.yml`, or any lockfile.
- A check that needs a browser, a write action on a stage, or a stage other than `test` goes into `VERIFICATION.md` as a manual owner check and does not block completion.

## Tasks

- [ ] 1. Record the baseline (before any change)

  - [ ] 1.1 Preflight
    - Confirm the branch is `dev`, `git fetch origin` succeeds, and `git merge-base --is-ancestor origin/test dev` is true
    - Save `git status --short` output in working notes as the list of pre-existing uncommitted paths that must never be staged by Commits 1 to 4
    - Confirm `node_modules` exists in all 8 packages and `./node_modules/.bin/eslint --version` prints `v10.14.0` in each; if a package lacks `node_modules`, run `npm ci --include=dev` there (no tracked file changes)
    - Confirm no `jest` process is running
    - _Requirements: 2.1, 11.4_

  - [ ] 1.2 Record test counts
    - Run the Component 1 test loop (all 8 packages, `NODE_ENV=test npm test`, `timeout 900s`); the whole loop takes about 1 minute
    - Record Test Suites and Tests lines (passed, failed, skipped, total) per package; if any suite fails, record it as pre-existing (Requirement 2.5)
    - _Requirements: 2.1, 2.2, 2.5_

  - [ ] 1.3 Record lint counts and md5 groups, and start `VERIFICATION.md`
    - Run the Component 1 lint-count and md5 commands
    - Create `.kiro/specs/0-0-8-lint-indent-and-code-style/VERIFICATION.md` from the skeleton in design.md and fill in the Baseline section with the commit SHA, the UTC date, the test counts, the lint counts, and the md5 sums per group
    - _Requirements: 2.3, 2.4_

- [ ] 2. Commit 1: indent-only conversion

  - [ ] 2.1 Run the indent-only command
    - Run the Component 2 loop in the 5 Tab packages; `read-function` exiting 1 for the two `import/` directive errors is expected
    - Confirm the changed-file counts are close to PLAN.md Section 3.3 (69, 74, 46, 4, 7) and investigate any large difference
    - _Requirements: 3.1, 3.2, 3.7_

  - [ ] 2.2 Prove the commit is whitespace-only and behavior-neutral
    - Run the L2 checks from Component 2: 0 content lines in `git diff -w -U0`, and no file whose added and removed counts differ
    - Rerun the indent-only command with `--fix-dry-run`; nothing remains except the two `read-function` directive errors
    - Run the md5 group check (L3) and the test loop (L1); counts equal the Baseline
    - Confirm `git status --short -- application-infrastructure/src/lambda` lists only modified tracked files
    - _Requirements: 3.3, 3.4, 3.5, 3.6_

  - [ ] 2.3 Commit and record the SHA
    - `git add -u -- application-infrastructure/src/lambda`, check `git diff --cached --name-only` holds only Lambda package files, then commit with the Component 2 message
    - Record the full 40-character SHA (`git rev-parse HEAD`) in `VERIFICATION.md`; from now on do not amend or rebase
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [ ] 3. Commit 2: remaining auto-fixes

  - [ ] 3.1 Run `lint:fix`
    - Run `npm run lint:fix` in all 8 packages (Component 3); non-zero exits are expected while unfixable findings remain
    - _Requirements: 4.1, 4.2_

  - [ ] 3.2 Review and verify
    - Read the whole diff as code; read the diffs of `utils/ingress-guard.js` (both copies), `utils/jwt-validator.js`, `utils/password-validator.js`, and `utils/rate-limiter.js` line by line and confirm no control-flow change
    - Confirm `read-function/utils/rate-limiter.js` and `auth-function/utils/window-calculator.js` keep their line counts (`wc -l` against `HEAD`)
    - Run L3 (md5 groups) and L1 (test counts equal the Baseline)
    - _Requirements: 4.3, 4.4, 4.5_

  - [ ] 3.3 Commit
    - `git add -u -- application-infrastructure/src/lambda`, check the staged names, commit with the Component 3 message, record the SHA in `VERIFICATION.md`
    - _Requirements: 11.1, 11.2, 11.4_

- [ ] 4. Commit 3, part A: ESLint configs

  - [ ] 4.1 Group A configs
    - Replace `eslint.config.js` in `auth-function`, `read-function`, `layers/doc-ai-common`, `layers/tier-common`, and `layers/search-common` with the Group A text in Component 4, byte for byte
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.7_

  - [ ] 4.2 Group B configs
    - Write `cleanup-function/eslint.config.js` and `doc-indexer/eslint.config.js` as the Group A text plus the header comment and `'no-console': 'off'` from Component 4; the two files are byte-identical
    - _Requirements: 5.6, 5.8_

  - [ ] 4.3 Group C config
    - In `s3-vectors-provisioner/eslint.config.js`, change only the rule block's `files`, `eqeqeq`, the test block's `files`, and add the two `sourceType` blocks; keep its header, `sourceType: 'commonjs'`, `URL` global, and `no-console` setting
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

  - [ ] 4.4 Check the configs
    - In each package, `node -e "require('./eslint.config.js')"` loads, and an ESLint run prints no `MODULE_TYPELESS_PACKAGE_JSON` warning
    - In `read-function`, `./node_modules/.bin/eslint --print-config tests/unit/utils/tool-catalog-revisions.test.jest.mjs` shows the rules and the test globals
    - md5 sums match within each of the three groups (Requirement 5.8); record them in `VERIFICATION.md`
    - Run `npm run lint:fix` once more in each package; expect no change, and keep any change for Commit 3
    - Confirm `eqeqeq` findings are 0 in every package and neither `password-validator.js` changed
    - _Requirements: 5.5, 5.7, 5.8_

- [ ] 5. Commit 3, part B: hand fixes in deployed code

  - [ ] 5.1 Cognito trigger logging in `auth-function/index.js`
    - Replace the two `console` calls with the `DebugAndLog.error` and `DebugAndLog.warn` calls in Component 5; keep `throw error;`, `return event;`, and the `// >!` comments
    - _Requirements: 6.1, 6.9_

  - [ ] 5.2 Remove the token-path debug line in `doc-indexer`
    - Delete `console.log(paramName);` in `doc-indexer/lib/index-builder.js`; keep `paramName`
    - _Requirements: 6.2_

  - [ ] 5.3 Optional catch bindings
    - Change each unused `catch (x)` in deployed code to `catch {`, including the two sites in each of the four `xray-capture.js` copies with the identical edit
    - Confirm the four `xray-capture.js` copies still have one md5, and the two `ingress-guard.js` copies still match
    - _Requirements: 6.3, 6.10_

  - [ ] 5.4 Reserved and unused parameters
    - Prefix unused documented parameters with `_` and rename their JSDoc `@param` names in the same edit: the DAO `options` and fetch `opts` parameters in `read-function`, `code` in `auth-function/services/voucher-redeem.js`, `ttl` and `limitPerWindow` in `read-function/utils/rate-limiter.js`, `ttlTimestamp` in `doc-indexer/lib/dynamo-writer.js`, `baseIndent` in `doc-indexer/lib/extractors/python.js`
    - Rename `isPublic` in `rate-limiter.js` to `_isPublic`
    - Confirm `rate-limiter.js` and `window-calculator.js` keep their line counts
    - _Requirements: 6.4, 6.8_

  - [ ] 5.5 Unused imports and dead locals
    - Remove `DebugAndLog` from the imports of `auth-function/services/key-regenerate.js` and `services/voucher-redeem.js`, `AWS` from `read-function/services/validation.js`, and `computeTtl` from `doc-indexer/lib/index-builder.js`
    - Delete the dead `ext` declaration in `doc-indexer/lib/index-builder.js` `getExtractor`
    - _Requirements: 6.5_

  - [ ] 5.6 Dead `command` objects in `checkBucketAccess`
    - Delete the `const command = ...` statement in `read-function/models/s3-templates.js` and `models/s3-starters.js`; keep the comments, `return true;`, and the `catch`; remove the command class from the `require` only if nothing else in the file uses it
    - Confirm every `checkBucketAccess` stub (`s3-templates.js`, `s3-starters.js`, `s3-common.js`) still returns `true`
    - _Requirements: 6.6, 16.2_

  - [ ] 5.7 Dead `logDiscoveryToolCall` in `services/documentation.js`
    - Delete the function and its JSDoc; run the `grep` check in Component 5
    - Run `tests/unit/utils/json-rpc-router-discovery-logging.test.js` alone with Jest under `timeout 300s`; it passes
    - _Requirements: 6.7_

  - [ ] 5.8 Remaining deployed-code findings
    - Run `eslint . -f json` in each package and fix any finding left in deployed code under the Component 5 rules; if one cannot be fixed under those rules, record it in `VERIFICATION.md` and stop before committing
    - _Requirements: 6.5, 6.9_

- [ ] 6. Commit 3, part C: test files, then commit

  - [ ] 6.1 Unused variables in test files
    - Fix the `no-unused-vars` findings in test files (about 12 in `auth-function`, 72 in `read-function`, 10 in `doc-indexer`) using the Component 6 table; keep every call whose binding is removed
    - _Requirements: 7.1, 7.2, 7.4_

  - [ ] 6.2 Stale directives and the `.mjs` test
    - Remove what remains of the `import/no-dynamic-require` and `global-require` directives in `read-function/tests/unit/models/doc-index-query-normalization.test.js`
    - If `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` exists, remove its unused `toolsWithoutRegistry` binding
    - _Requirements: 7.1, 7.3_

  - [ ] 6.3 Checkpoint and commit
    - `npm run lint` (still `eslint .` at this point) exits 0 with no warning in all 8 packages (L4)
    - Run the L5 assertion guard from Component 6 and confirm every printed line is a binding removal that keeps its call
    - Run L3 (md5 groups) and L1 (test counts equal the Baseline)
    - `git add -u -- application-infrastructure/src/lambda`, check the staged names include the 8 configs and no `package.json`, commit with the Component 6 message, record the SHA
    - _Requirements: 6.10, 7.5, 8.2, 11.1, 11.2_

- [ ] 7. Commit 4, part A: scripts, gate, and dotfiles

  - [ ] 7.1 `lint` scripts
    - In all 8 `package.json` files, change `"lint": "eslint ."` to `"lint": "eslint . --max-warnings 0"` with a single-line edit; `lint:fix` stays; no lockfile changes
    - Run `npm run lint` in all 8 packages; each exits 0
    - _Requirements: 8.1, 8.2, 8.3_

  - [ ] 7.2 Build gate in `buildspec.yml`
    - Add the comment and `npm run lint || exit 1` after `npm install --include=dev` in the function loop and after `npm ci --include=dev` in the layer loop, as in Component 7
    - Confirm `git diff application-infrastructure/buildspec.yml` shows exactly 4 added lines and none removed, and the file parses as YAML; run the `bash -c` shell-logic check from Component 7
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

  - [ ] 7.3 Prove the gate rejects violations
    - Run the two `--stdin` probes in `auth-function` from Component 7; both exit 1, and no file is written
    - Record the outputs in `VERIFICATION.md`
    - _Requirements: 9.6_

  - [ ] 7.4 `.editorconfig`, `.gitignore`, and `.git-blame-ignore-revs`
    - Create `.editorconfig` with the exact Component 7 content
    - Add `!.editorconfig` and `!.git-blame-ignore-revs` after `!.config.kiro` in `.gitignore`
    - Create `.git-blame-ignore-revs` with the comment line and the Commit 1 SHA from task 2.3
    - Confirm `git check-ignore -v .editorconfig .git-blame-ignore-revs` prints nothing, and run the two `git blame` checks in Component 7
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

- [ ] 8. Commit 4, part B: documentation, then commit

  - [ ] 8.1 Write `docs/developer/code-style.md`
    - Follow the 9-part outline in Component 7, with the language named on every code fence and realistic commands
    - _Requirements: 12.1, 12.6_

  - [ ] 8.2 Link and architecture text
    - Add the "Code style and lint" line under "Guides" in `docs/developer/README.md`, after the "Testing guide" line
    - Change `ARCHITECTURE.md` line 940 (Build Pipeline step 2) to the Component 7 text; change nothing else
    - _Requirements: 12.2, 12.3_

  - [ ] 8.3 Check the documentation
    - Confirm every relative link added resolves to an existing file
    - Confirm `DEPLOYMENT.md`, `docs/admin-ops`, and `docs/end-user` need no change, using the reasons in Component 7, and record the check in `VERIFICATION.md`; do not edit `docs/developer/testing.md`
    - _Requirements: 12.4, 12.5, 12.6_

  - [ ] 8.4 Final local checkpoint and Commit 4
    - Run L4 (lint in all 8 packages) and L1 (test counts equal the Baseline) once more
    - Stage by path with the Component 7 `git add` list, confirm `git diff --cached --name-only` matches it exactly, commit with the Component 7 message, record the SHA
    - Confirm `git log --oneline origin/dev..dev` shows exactly Commits 1 to 4, in order
    - _Requirements: 1.1, 1.2, 11.1, 11.2, 11.4_

- [ ] 9. Deploy the test stage

  - [ ] 9.1 Take the pre-push snapshot (P0)
    - Load `.env`; confirm the pipeline has no execution `InProgress` (`list-pipeline-executions`); if one is running, wait for it to finish
    - Record in `VERIFICATION.md`: stack status and `LastUpdatedTime`; `LastModified`, `CodeSha256`, and layer ARNs for the Read, Auth, Cleanup, and DocIndexer functions; the 24-hour error-line count per function log group (V6 pattern); the current UTC time
    - _Requirements: 13.2, 14.3, 14.6_

  - [ ] 9.2 Push `dev` and fast-forward `test`
    - Run the Push block in design.md: `git push origin dev`, then `git push origin dev:test` (fast-forward only), then update the local `test` ref; use the `--no-ff` fallback only if `origin/test` is not an ancestor of `dev`
    - Record the pushed SHA and the push time (UTC, and as milliseconds for `--start-time`)
    - _Requirements: 11.5, 13.1, 13.4_

- [ ] 10. Verify on the test stage (read-only)

  - [ ] 10.1 V1: pipeline execution
    - Find the execution whose source revision is the pushed SHA and poll every 60 seconds until it ends; recent test-stage runs took 7 to 10 minutes, so give up after 60 minutes and record a timeout
    - Pass: execution `Succeeded`, with Source, Build, Deploy, and PostDeploy succeeded
    - If it failed, follow the Error handling table in design.md; any fix is a new commit on `dev`, then repeat tasks 9.2 and 10
    - _Requirements: 14.1, 14.9_

  - [ ] 10.2 V2: build log shows the gate
    - Read the Build action's CodeBuild log with the V2 commands
    - Pass: 8 `> eslint . --max-warnings 0` lines, each after its package's `Processing ...` line and before its `> jest` line, and no ESLint problem summary
    - _Requirements: 14.2_

  - [ ] 10.3 V3: stack and function versions
    - Pass: stack `UPDATE_COMPLETE` after the push; the four functions updated after the push with `State` `Active`, `LastUpdateStatus` `Successful`, and a new `CodeSha256`; the `doc-ai-common` layer version is higher than in P0
    - _Requirements: 14.3_

  - [ ] 10.4 V4: MCP requests
    - Send `server/discover` without a key, then `initialize`, `tools/list`, `tools/call list_categories`, and `tools/call search_documentation` with `mcp_call`
    - Pass: each has a result, no error, and `isError` false; a `429` is retried once after the window
    - _Requirements: 13.3, 13.5, 14.4_

  - [ ] 10.5 V5: Auth function
    - Send the V5 GET to `/mcp/auth/profile` with an invalid bearer token
    - Pass: a 4xx JSON response, expected `401` with `{"error":"Unauthorized"}`; a 5xx fails
    - _Requirements: 14.5_

  - [ ] 10.6 V6: function logs
    - Run the V6 log query for the four functions from the push time
    - Pass: no new import, syntax, or unhandled errors in the Read and Auth functions compared with P0; for DocIndexer and Cleanup, check for a run since the push and apply the same check if there was one
    - _Requirements: 14.6_

  - [ ] 10.7 Record results and manual checks
    - Write each check's command (secrets shown as variable names), time, and result into `VERIFICATION.md`
    - Write the manual owner checks from design.md (password-reset trigger log line, DocIndexer and Cleanup runs if none happened, promotion to `beta` and `prod`), each with why it could not run unattended
    - Write the follow-ups for the owner listed in the `VERIFICATION.md` skeleton
    - Confirm with `grep` that `VERIFICATION.md` does not contain the API key value (compare inside the shell without printing it, for example `grep -cF -- "$TEST_MCP_API_KEY" VERIFICATION.md` prints 0)
    - _Requirements: 13.5, 13.6, 14.7, 14.8, 16.5_

- [ ] 11. Update the CHANGELOG and finish (final task)

  - [ ] 11.1 Add the changelog entry
    - Repeat the version lookup: the newest version heading in `CHANGELOG.md` is `## v0.0.8 (unreleased)` and it is the only `(unreleased)` heading; if not, leave the file unchanged and record that in `VERIFICATION.md`
    - Add the `### Changed` entry from Component 8 under `## v0.0.8 (unreleased)`, below the owner's `- TODO` line, without changing any dated section, intro text, or other entry
    - Confirm `git diff CHANGELOG.md` shows only the owner's heading block and the new lines, that the spec link and the `docs/developer/code-style.md` link resolve from the repository root, and that there is no issue link
    - _Requirements: 15.1, 15.2, 15.3, 15.4_

  - [ ] 11.2 Commit 5 and push `dev`
    - `git add -- CHANGELOG.md .kiro/specs/0-0-8-lint-indent-and-code-style/`, confirm `git diff --cached --name-only` lists only `CHANGELOG.md` and files in this spec directory, commit with the Component 8 message, `git push origin dev`
    - Do not merge Commit 5 into `test`
    - _Requirements: 11.1, 11.2, 11.4, 11.6_

  - [ ] 11.3 Final report
    - Confirm `git status --short` shows only the pre-existing owner edits saved in task 1.1 (minus `CHANGELOG.md`), and that no `jest` process is running
    - Report: the five commit SHAs, Baseline versus final test counts per package, V1 to V6 results, the manual owner checks, and the follow-ups (prune-tests keeps the lint line and checks the mid-block test failure behavior; `0-0-8-rate-limit-record-shared-across-tiers` re-derives its `rate-limiter.js` citations; 2-space style in the other 0-0-8 specs; the `- TODO` line under v0.0.8; marking this spec done in `TODO.md` is left to the owner)
    - _Requirements: 14.7, 16.3, 16.5_

## Task Dependency Graph

The sub-tasks run strictly in order, one per wave; each depends on the one before it. None run in parallel, because each commit's checks compare against the state the previous commit left.

```json
{
  "waves": [
    {"id": 0, "tasks": ["1.1"]},
    {"id": 1, "tasks": ["1.2"]},
    {"id": 2, "tasks": ["1.3"]},
    {"id": 3, "tasks": ["2.1"]},
    {"id": 4, "tasks": ["2.2"]},
    {"id": 5, "tasks": ["2.3"]},
    {"id": 6, "tasks": ["3.1"]},
    {"id": 7, "tasks": ["3.2"]},
    {"id": 8, "tasks": ["3.3"]},
    {"id": 9, "tasks": ["4.1"]},
    {"id": 10, "tasks": ["4.2"]},
    {"id": 11, "tasks": ["4.3"]},
    {"id": 12, "tasks": ["4.4"]},
    {"id": 13, "tasks": ["5.1"]},
    {"id": 14, "tasks": ["5.2"]},
    {"id": 15, "tasks": ["5.3"]},
    {"id": 16, "tasks": ["5.4"]},
    {"id": 17, "tasks": ["5.5"]},
    {"id": 18, "tasks": ["5.6"]},
    {"id": 19, "tasks": ["5.7"]},
    {"id": 20, "tasks": ["5.8"]},
    {"id": 21, "tasks": ["6.1"]},
    {"id": 22, "tasks": ["6.2"]},
    {"id": 23, "tasks": ["6.3"]},
    {"id": 24, "tasks": ["7.1"]},
    {"id": 25, "tasks": ["7.2"]},
    {"id": 26, "tasks": ["7.3"]},
    {"id": 27, "tasks": ["7.4"]},
    {"id": 28, "tasks": ["8.1"]},
    {"id": 29, "tasks": ["8.2"]},
    {"id": 30, "tasks": ["8.3"]},
    {"id": 31, "tasks": ["8.4"]},
    {"id": 32, "tasks": ["9.1"]},
    {"id": 33, "tasks": ["9.2"]},
    {"id": 34, "tasks": ["10.1"]},
    {"id": 35, "tasks": ["10.2"]},
    {"id": 36, "tasks": ["10.3"]},
    {"id": 37, "tasks": ["10.4"]},
    {"id": 38, "tasks": ["10.5"]},
    {"id": 39, "tasks": ["10.6"]},
    {"id": 40, "tasks": ["10.7"]},
    {"id": 41, "tasks": ["11.1"]},
    {"id": 42, "tasks": ["11.2"]},
    {"id": 43, "tasks": ["11.3"]}
  ]
}
```

```mermaid
flowchart TD
    T1[1 Baseline] --> T2[2 Commit 1 indent-only]
    T2 --> T3[3 Commit 2 auto-fixes]
    T3 --> T4[4 Configs]
    T4 --> T5[5 Deployed-code fixes]
    T5 --> T6[6 Test-file fixes, Commit 3]
    T6 --> T7[7 Scripts, gate, dotfiles]
    T7 --> T8[8 Docs, Commit 4]
    T8 --> T9[9 Push dev, fast-forward test]
    T9 --> T10[10 Test-stage checks]
    T10 --> T11[11 CHANGELOG, Commit 5, report]
    T10 -- check fails, fix needed --> FIX[New commit on dev] --> T9
```

## Notes

- Expected durations: the 8 Jest suites take about 1 minute in total (measured 2026-12-11), so each L1 run is short. Tasks 5 and 6 are the bulk of the work, about 174 hand fixes. A test-stage pipeline run took 7 to 10 minutes in the five most recent executions.
- The ISSUE's test totals (Read 2268, Auth 511) are stale. Compare only against the Baseline from task 1.2.
- Task 7.4 needs the Commit 1 SHA from task 2.3. Do not amend or rebase after task 2.3, or that SHA becomes wrong.
- The sibling spec `0-0-8-pin-auth-page-cdn-script` runs after this one and shares no files with it. Leave its directory alone.
