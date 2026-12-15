# Implementation plan

Run the tasks in order. Each task cites the design section it implements (`design.md`) and the requirements it satisfies. The implementing agent makes no AWS call, sends no request to a stage, commits nothing, and pushes nothing (Requirement 7.3). Leave every change uncommitted for the owner.

## Notes

- **Repository root** is the directory that holds `CHANGELOG.md`. **Read function package** is `application-infrastructure/src/lambda/read-function/`. **Guard file** is `tests/unit/architecture/openapi-integration-targets.test.js` inside that package.
- **GUARD** means this command, run from the Read function package:

  ```bash
  timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/architecture/openapi-integration-targets.test.js
  ```

- **Full suite** means `NODE_ENV=test timeout 600s npm test` from the Read function package. Do not call `npm test` from inside a test file.
- **Jest process check** means `pgrep -af jest || echo "no jest processes"`. Run and record it immediately before and after every Jest run.
- Record results in `VERIFICATION.md` in this spec directory, under the matching L-number from `design.md`'s testing strategy.
- Design text shown in blockquotes (`>`) is quoted for display. Copy the text without the leading `> `.

## Tasks

- [x] 1. Confirm the starting state
  - [x] 1.1 Run `git status --short` at the repository root. Expect only `?? .kiro/specs/0-0-8-remove-read-lambda-permission/`. If a tracked file has changes, stop and ask the owner. Do not stash or reset.
  - [x] 1.2 Confirm the line numbers this plan depends on: `template.yml` 2143 (alias block header), 2151 to 2160 (temporary note and `ReadLambdaPermission`), `docs/developer/gradual-deployment.md` 145, 147, 153, and 155 to 162, `TODO.md` 15, and `CHANGELOG.md` 18 (the `template.yml` entry under `### Security` in `v0.0.8`). If a number differs, stop and update the re-check table in `design.md` before editing.
  - [x] 1.3 Confirm `node_modules/jest/bin/jest.js` exists in the Read function package. If it does not, run `npm ci` there. This changes no tracked file.
  - [x] 1.4 Run the Jest process check (L5a). Then run the full suite once before any edit and record its suite and test counts as the baseline. The later count change should be exactly the 22 tests added in task 2.
  - [x] 1.5 Run the Jest process check (L5b) immediately after the baseline suite. Record the result and stop before task 2 if a Jest process remains.
  - _Requirements: 5.4, 5.5, 7.1, 7.3_

- [x] 2. Add guard assertion T7 to the Guard file
  - [x] 2.1 Confirm the names the design relies on exist in the Guard file: `loadTemplate`, `buildCfnSchema`, `ALIASED_FUNCTIONS`, `STEERING_FILE`, `STEERING_SECTION`, `expectNoViolations`, and the `js-yaml` import as `yaml`. Planning checked these, but re-check before editing.
  - [x] 2.2 Update the file header (`design.md` Component 2.5). Add the spec reference to `0-0-8-remove-read-lambda-permission`, add `2.1 to 2.7 (0-0-8)` to the requirements line, and add the T7 line to the assertion list.
  - [x] 2.3 Add `PERMISSION_TYPE`, `substitutionText`, `ownFunctionName`, `isUnqualifiedReference`, `renderUnqualifiedGrantMessage`, and `collectUnqualifiedGrants` below the existing helpers, with `@private` JSDoc like the others. `substitutionText` must accept scalar and two-item substitution forms so T7 cannot miss a function whose own `FunctionName` uses a sequence. Use the code in `design.md` Component 2.2. Add no dependency (Requirement 2.6).
  - [x] 2.4 Add `DEFAULT_OWN_FUNCTION_NAME`, `loadFixtureResources`, `FLAGGED_FIXTURES` (16 objects), and `ACCEPTED_FIXTURES` (5 objects) from `design.md` Component 2.3. Each fixture has `label` and `functionNameYaml`; the two own-name sequence fixtures also have `ownFunctionNameYaml`. Cover scalar and two-item short and long `Fn::Sub` forms for the function's own name. Write the YAML strings that contain single quotes with double-quote JavaScript delimiters, which the lint rule allows.
  - [x] 2.5 Add `describe('Template Lambda permissions')` after the existing `describe('Template alias declaration')` block, at the end of the top-level `describe`. Include the `>!` comment above T7 (Requirement 2.7), the T7 test, and the two `it.each` blocks. Use `$label` in each object-table test title. That adds 22 tests: T7, 16 flagged fixtures, and 5 accepted fixtures. Do not use `.skip` or `.only`.
  - [x] 2.6 Create `VERIFICATION.md` in this spec directory with the section skeleton from `design.md` Component 5: Local validation (L1 to L9, each as a heading) and Stage checks (Setup, `test`, `beta`, `prod`, If a check fails). Leave the bodies empty for now.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 5.3, 6.1_

- [x] 3. Red run: confirm T7 catches the real grant before the template changes
  - [x] 3.1 Run the Jest process check (L5a) immediately before GUARD, record it, then run GUARD against the unchanged template.
  - [x] 3.2 Expect T7 to fail with one violation. The message names `ReadLambdaPermission`, the function `ReadLambdaFunction`, and `"${ReadLambdaFunction}"`, and points to `.kiro/steering/openapi-spec-sync.md` ("Integration Targets and Lambda Permissions"). Expect T1 to T6 and the 21 fixture tests to pass. If T7 passes, stop: the check does not see the grant, so fix the helper before editing the template. If T1 to T6 fail, stop: a schema or helper change broke existing assertions.
  - [x] 3.3 Record the test counts and the T7 message under L1 in `VERIFICATION.md`. Run the Jest process check (L5b).
  - _Requirements: 5.1, 5.3, 5.5_

- [x] 4. Remove `ReadLambdaPermission` from `template.yml`
  - [x] 4.1 Replace the header at line 2143 with `# -- API Gateway invoke permission for the Read function: generated by SAM (see below) --`. Keep the seven `>!` lines (2144 to 2149) unchanged, byte for byte.
  - [x] 4.2 Delete lines 2151 to 2160: the three-line temporary note and the `ReadLambdaPermission` resource. Keep exactly one blank line between the alias block and the `# -- Log Group with retention policy --` line. The design's After block omits the blank line, but the file separates sections with blank lines, and two consecutive blanks would be wrong.
  - [x] 4.3 Run `grep -c ReadLambdaPermission application-infrastructure/template.yml`. Expect `0` (L3).
  - [x] 4.4 Run `git diff -- application-infrastructure/template.yml`. Confirm the diff holds only the header replacement and the deleted lines. Confirm `template-openapi-spec.yml` is unchanged.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_

- [x] 5. Green run
  - [x] 5.1 Run the Jest process check (L5a) immediately before GUARD, record it, then run GUARD against the edited template (L2). Expect T1 to T7 and all 22 new tests to pass. Record the counts in `VERIFICATION.md`.
  - [x] 5.2 Run the Jest process check (L5b).
  - _Requirements: 1.7, 5.2, 5.5_

- [x] 6. Update the gradual deployment page (`docs/developer/gradual-deployment.md`)
  - [x] 6.1 Replace the paragraph at line 145 with the replacement text in `design.md` Component 3 (the two paragraphs in the first blockquote). Remove the "temporary revert safety net" and "scheduled for removal" wording, and remove the `TODO.md` link. The text must state that `ReadLambdaPermissionLive` was removed in v0.0.7 and `ReadLambdaPermission` in v0.0.8, and must include the revert-order sentence.
  - [x] 6.2 Replace the sentence at line 147 with the text from the second blockquote in `design.md` Component 3. It names the three places the deviation is recorded: the Alias explanation in `template.yml`, the steering section, and the page. It must not mention a comment "above `ReadLambdaPermission`".
  - [x] 6.3 In the sentence at line 153, append `and keeps unqualified grants for aliased functions out of template.yml` after "keeps the integration on the alias". This follows `design.md` Readings item 4.
  - [x] 6.4 Add the T7 row after the T6 row in the table at lines 155 to 162. Use the row text from `design.md` Component 3.
  - [x] 6.5 Search `.kiro/steering/openapi-spec-sync.md` for `ReadLambdaPermission` and for the grant wording. At planning time the file had no mention of the grant. Its line 136 describes the unqualified ARN as the integration target, which is a different point. Leave the file unchanged, and record the search result in `VERIFICATION.md`.
  - [x] 6.6 Confirm the link `../../.kiro/steering/openapi-spec-sync.md` on the page resolves to an existing file.
  - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6_

- [x] 7. Run the quality gates in the Read function package (L4)
  - [x] 7.1 Run `npm run lint`. It must report no errors and no warnings (the script uses `--max-warnings 0`). Fix only problems in lines this change touched.
  - [x] 7.2 Run the Jest process check (L5a) immediately before the full suite and record it. Then run the full suite. Expect every test to pass. Record the suite and test counts, and confirm the test count rose by 22 over the baseline from task 1.4.
  - [x] 7.3 Run the Jest process check (L5b).
  - _Requirements: 5.4, 5.5_

- [x] 8. Write the stage checks section of `VERIFICATION.md` (`design.md` Component 5)
  - [x] 8.1 Write the Setup text from `design.md` Component 5. It covers the order of stage runs (`test`, then `beta`, then `prod`), the timing, the variables the owner sets, the required tools, and the rules for what goes in the Record.
  - [x] 8.2 Write the `test`, `beta`, and `prod` subsections. Each has the command block from `design.md` Component 5 with `EXPECTED_STAGE` set to its own stage. Retain the required-variable and stage-match guard exactly: it must print `STOP` and skip all AWS and HTTP calls when a variable is missing or `STAGE_ID` does not match the subsection.
  - [x] 8.3 Check the syntax of each command block without running it. Copy the block to a file under `/tmp`, run `bash -n` on it, then delete the copy. `bash -n` only parses, so no AWS call or HTTP request occurs.
  - [x] 8.4 Write the result table for each stage, using the columns from `design.md` Component 5: Check, Expected, Result (PASS / FAIL), Date (UTC), Deployed commit. Leave the result cells blank for the owner.
  - [x] 8.5 Write the "If a check fails" text from `design.md` Component 5. It tells the owner to stop, not to promote to the next stage, and to revert through the pipeline. It must not suggest a console change or `aws lambda add-permission`.
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

- [x] 9. Add the changelog entry and the TODO checkbox (`design.md` Component 4)
  - [x] 9.1 Repeat the version lookup from `changelog-convention-application.md`. The newest heading must be `## v0.0.8 (unreleased)`, and it must be the only `(unreleased)` heading. At planning time it was line 8 and the only one. If either condition fails, stop and ask the owner.
  - [x] 9.2 Confirm the affected range before writing it (L9). Do not treat the latest commit that edited a dated changelog heading as the release snapshot: this repository may add or reformat headings later. First run `git tag --list 'v0.0.*'`. If tags provide snapshots for every release from v0.0.1 through v0.0.7, inspect each tag's `application-infrastructure/template.yml` and confirm it contains `ReadLambdaPermission:`. Otherwise, record the history evidence: `git log --format='%h %ad %s' --date=short -S 'ReadLambdaPermission:' -- application-infrastructure/template.yml` must show introduction in `5ec1235` on 2026-02-24; `git log --format='%h %ad %s' --date=short -G '^[[:space:]]*ReadLambdaPermission:' -- application-infrastructure/template.yml` must show no later declaration removal or re-addition; and `grep -nE '^## v0\.0\.[1-7] \([0-9]{4}-[0-9]{2}-[0-9]{2}\)' CHANGELOG.md` must show dated v0.0.1 through v0.0.7 headings later than 2026-02-24. Record which evidence path was used under L9. If a tag or history result contradicts the range, correct the entry. Do not change the working tree.
  - [x] 9.3 Insert the entry from `design.md` Component 4 under `### Security` in `v0.0.8`, directly after the `template.yml` entry at line 18 ("the Read role reads only the configured buckets"). Use the wording and the `[Spec: ...]` link exactly as in the design. Keep the entry to two sentences before the link, and state no severity or exploit detail. Write the component as `` `template.yml` `` with backticks, as the neighbouring entries do.
  - [x] 9.4 Tick line 15 of `TODO.md` and make its first words a link to `.kiro/specs/0-0-8-remove-read-lambda-permission/SPEC.md`. Keep the rest of the line. Change no other line.
  - [x] 9.5 Run `git diff -U0 -- CHANGELOG.md` and confirm the only addition is the new entry under `v0.0.8`'s `### Security`. Confirm no dated section and no intro text changed. Run `git diff -- TODO.md` and confirm only line 15 changed.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [x] 10. Final validation and record
  - [x] 10.1 Search for the grant in the other documents (L6): `grep -rn -i -e ReadLambdaPermission -e unqualified ARCHITECTURE.md DEPLOYMENT.md README.md docs/admin-ops docs/end-user`. Expect only `docs/admin-ops/deployment/README.md:83`, which describes the v0.0.7 migration in the past tense. Record the result. Edit none of these files.
  - [x] 10.2 Confirm every link target in the changed text exists (L7): the page link from task 6.6, the `[Spec: ...]` directory link in the changelog entry, and the `SPEC.md` link on the TODO line. Use `test -e` on each.
  - [x] 10.3 Run `git diff --stat` and `git status --short` (L8). Expect tracked changes only in `application-infrastructure/template.yml`, the Guard file, `docs/developer/gradual-deployment.md`, `CHANGELOG.md`, and `TODO.md`. Expect the only untracked path to be this spec directory. Make no commit and no push.
  - [x] 10.4 Run the Jest process check (L5b).
  - [x] 10.5 Tell the owner the local results, that the changes are uncommitted, and that the stage checks in `VERIFICATION.md` run after each stage's pipeline deploy, in the order `test`, `beta`, `prod`.
  - _Requirements: 3.4, 3.6, 5.5, 5.6, 6.1, 7.1, 7.3_
