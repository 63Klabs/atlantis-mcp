# Requirements Document

## Introduction

**`npm run lint` passes in every Lambda package and is enforced by the build.** Five of the eight Lambda packages fail `npm run lint` today, almost entirely on the `indent` rule: the shared ESLint config requires 2 spaces and 165 tracked files use tabs. Lint is not run by any buildspec, so the red baseline blocks nothing and checks nothing. This feature converts the tab-indented files to 2 spaces in a whitespace-only commit that `git blame` can skip, applies the remaining auto-fixes and about 75 hand fixes in deployed code (plus unused-variable edits in tests), adjusts the ESLint configs where the plan decided to, adds a JavaScript-only `.editorconfig`, and adds `npm run lint` with `--max-warnings 0` before `npm test` in both build loops of `buildspec.yml`. No runtime behavior changes.

See [ISSUE.md](ISSUE.md) for the problem report (background only) and [PLAN.md](PLAN.md) for the evidence, measurements, and the locked decisions D1 to D10 (PLAN.md Section 9). PLAN.md is the source of truth. Every planning question is answered and the plan is locked.

### Guiding constraints

1. **Formatting must not hide logic changes.** The whitespace-only conversion is its own commit and is proven whitespace-only. Token-changing fixes are in later commits that are reviewed as code.
2. **Same tests, same results.** Every package's passed, failed, and skipped counts after each commit equal the counts recorded before the first change. No assertion is added, removed, or altered.
3. **Lambda packages only.** Nothing under `src/static`, `postdeploy-scripts`, `application-infrastructure/tests/`, `template.yml`, or `buildspec-postdeploy.yml` changes.
4. **Identical copies stay identical.** Files that are byte-identical across packages today stay byte-identical after every commit.
5. **Small, carry-forward build change.** One commented line per loop in `buildspec.yml`, so later 0-0-8 specs can keep it without conflict.
6. **Existing conventions.** Atlantis guardrails in `AGENTS.md`, the application changelog convention, `// >!` security-comment notation, and the workspace test rules (new tests are Jest `*.jest.mjs`; no test runs `npm test`). This feature adds no tests.

### Decisions carried forward from PLAN.md

| # | Decision (PLAN.md Section 9) | Requirements |
|---|------------------------------|--------------|
| D1 | 2 spaces everywhere; the `indent` rule is unchanged | 3 |
| D2 | Whitespace and unused-variable edits in test files are allowed, with no assertion changed, proven by per-package test counts recorded before and after | 2, 7 |
| D3 | Lint scope is the 8 Lambda packages only | 1, 16 |
| D4 | `auth-function/index.js` uses `DebugAndLog` for its two `console` calls; `cleanup-function` and `doc-indexer` turn `no-console` off with a `// >!` comment; the debug line `doc-indexer/lib/index-builder.js:145` is removed | 5, 6 |
| D5 | Separate commits (indent-only, other auto-fixes, config and hand fixes, guardrails); `.git-blame-ignore-revs` lists only the indent-only commit; `blame.ignoreRevsFile` is documented | 3, 4, 10, 11, 12 |
| D6 | `eqeqeq: ['error', 'always', { null: 'ignore' }]` in all 8 configs; neither `password-validator.js` is edited | 5, 6 |
| D7 | Root `.editorconfig` for `[*.{js,mjs,cjs}]` only, with a `.gitignore` exception | 10 |
| D8 | Rules apply to `.js`, `.mjs`, and `.cjs`; test globals apply to `*.jest.mjs` and `tests/**/*.mjs`; per-extension `sourceType` blocks | 5 |
| D9 | `npm run lint` before `NODE_ENV=test npm test` in both `buildspec.yml` loops; `lint` becomes `eslint . --max-warnings 0`; static-site and verifier lint and the stale `testing.md` scripts fold into `0-0-8-prune-tests-and-ensure-automation` | 8, 9, 16 |
| D10 | The `checkBucketAccess` stub gap is a separate issue; this spec only removes the dead `command` objects and the stubs keep returning `true` | 6, 16 |

### Additions beyond PLAN.md

Small refinements made while writing these requirements, within the locked decisions:

- The owner's requirement for unattended verification on the test stage is included verbatim as Requirement 13, and Requirement 14 lists the read-only checks it covers.
- A local, write-free proof that the gate rejects a violation (`eslint --stdin`), since breaking the test-stage build on purpose would be a write action on a stage (Requirement 9.6).
- Explicit path-scoped staging for every commit, because the working tree carries uncommitted owner edits to `CHANGELOG.md`, `TODO.md`, and other specs (Requirement 11.4).
- A fifth commit on `dev` only, for `CHANGELOG.md`, `VERIFICATION.md`, and this spec's documents, which is not merged into `test` because it changes no deployed file (Requirement 11.6).

## Glossary

- **System**: This feature as a whole: the source edits, config and script changes, guardrail files, the buildspec lines, the documentation, the changelog entry, and the test-stage verification.
- **Lambda packages**: The 8 directories under `application-infrastructure/src/lambda/` that have their own `package.json` and `eslint.config.js`: `auth-function`, `read-function`, `doc-indexer`, `cleanup-function`, `s3-vectors-provisioner`, `layers/doc-ai-common`, `layers/tier-common`, `layers/search-common`.
- **Tab packages**: The 5 Lambda packages with tab-indented files: `auth-function`, `read-function`, `doc-indexer`, `cleanup-function`, `layers/doc-ai-common`.
- **Indent-only command**: The ESLint invocation in PLAN.md Section 3.3, run with `--fix`: `./node_modules/.bin/eslint --no-config-lookup --report-unused-disable-directives-severity off --rule '{"indent":["error",2,{"SwitchCase":1}],"no-trailing-spaces":"error"}' --fix .`
- **Baseline**: The per-package passed, failed, and skipped test counts, ESLint error and warning counts, and md5 sums of the Identical-copy groups, recorded before any change (Requirement 2).
- **Identical-copy groups**: `xray-capture.js` in `auth-function/utils`, `read-function/utils`, `doc-indexer/lib`, and `layers/doc-ai-common/nodejs` (4 copies); `utils/ingress-guard.js` in `auth-function` and `read-function` (2 copies); and the ESLint configs (Requirement 5.8).
- **Deployed code**: Files in a Lambda package that ship in the Lambda artifact, meaning every linted file not under a `tests/` directory and not matching `*.test.js` or `*.jest.mjs`. The `eslint.config.js` files are config, not deployed code.
- **Test files**: Linted files under a `tests/` directory or matching `*.test.js` or `*.jest.mjs`.
- **Commit 1 to Commit 5**: The commits on `dev` defined in Requirement 11.
- **Gate**: The `npm run lint` line added to each build loop in `application-infrastructure/buildspec.yml`.
- **Test stage**: The `test` stage, deployed by CodePipeline from the `test` branch and described by the git-ignored `.env` file at the repository root.
- **Owner**: The repository owner.

## Requirements

### Requirement 1: Scope

**User Story:** As a maintainer, I want the change confined to the Lambda packages and a few repository-level files, so that it does not collide with the other 0-0-8 specs or touch infrastructure.

#### Acceptance Criteria

1. THE System SHALL change files only in: the 8 Lambda packages (source, tests, `eslint.config.js`, and `package.json` `scripts.lint`); the repository-root `.editorconfig`, `.git-blame-ignore-revs`, and `.gitignore`; `application-infrastructure/buildspec.yml`; `docs/developer/code-style.md`, `docs/developer/README.md`, and `ARCHITECTURE.md`; `CHANGELOG.md`; and this spec directory.
2. THE System SHALL NOT change anything under `application-infrastructure/src/static`, `application-infrastructure/postdeploy-scripts`, or `application-infrastructure/tests/`, nor `template.yml`, `template-openapi-spec.yml`, `buildspec-postdeploy.yml`, any `package-lock.json`, any `node_modules` content, or any dependency version.
3. THE System SHALL NOT edit `.kiro/specs/0-0-8-pin-auth-page-cdn-script/`, any other spec directory, `TODO.md`, or any file under `.kiro/steering/`.
4. THE System SHALL NOT change any ESLint rule other than those named in Requirement 5.

### Requirement 2: Baseline before any change

**User Story:** As the owner, I want test and lint results recorded before the first edit, so that every later commit can be shown to keep behavior and test intent unchanged (D2).

#### Acceptance Criteria

1. BEFORE Commit 1, THE implementer SHALL run each Lambda package's Jest suite and record the passed, failed, skipped, and total test counts and the suite counts per package.
2. THE test runs SHALL use the same command as the build (`NODE_ENV=test npm test`), run from a shell in the package directory under a `timeout`. No test file SHALL call `npm test`, and this feature SHALL add no test that spawns a test runner.
3. BEFORE Commit 1, THE implementer SHALL record per package the ESLint error and warning counts from `eslint . -f json`, and the md5 sums of every file in the Identical-copy groups.
4. THE Baseline SHALL be written to `VERIFICATION.md` in this spec directory, with the commit it was taken at.
5. IF any baseline suite fails, THEN THE implementer SHALL record the failing tests as pre-existing and SHALL compare later runs against the recorded counts, not against zero failures.

### Requirement 3: Indent-only conversion (Commit 1)

**User Story:** As a reviewer, I want the tab-to-space conversion in a commit that is provably whitespace-only, so that I can trust it without reading 200 files and `git blame` can skip it (D1, D5).

#### Acceptance Criteria

1. THE implementer SHALL run the Indent-only command in each Tab package and SHALL NOT run any other fixer for this commit.
2. THE Indent-only command SHALL keep `--report-unused-disable-directives-severity off`, so that no `eslint-disable` comment is removed.
3. WHEN the command has run, THE implementer SHALL confirm that `git diff -w` over the Lambda packages is empty, and that `git diff --numstat` shows equal added and removed line counts for every changed file.
4. WHEN the command has run, THE Indent-only command run again in dry-run mode SHALL report no remaining `indent` or `no-trailing-spaces` problem in any Tab package, apart from the two stale `import/` directive errors in `read-function` (PLAN.md Section 3.3).
5. THE files in each Identical-copy group SHALL still have equal md5 sums after Commit 1.
6. THE per-package test counts after Commit 1 SHALL equal the Baseline.
7. THE `indent` rule in every config SHALL remain `['error', 2, { SwitchCase: 1 }]`.

### Requirement 4: Remaining auto-fixes (Commit 2)

**User Story:** As a reviewer, I want the token-changing auto-fixes in their own commit, so that I review them as code changes (D5).

#### Acceptance Criteria

1. THE implementer SHALL run `npm run lint:fix` in each Lambda package with the configs as they are before Commit 3.
2. THE Commit 2 diff SHALL contain only changes produced by that command.
3. THE per-package test counts after Commit 2 SHALL equal the Baseline.
4. THE files in each Identical-copy group SHALL still have equal md5 sums after Commit 2.
5. THE implementer SHALL read the Commit 2 diff of `utils/ingress-guard.js`, `utils/jwt-validator.js`, `utils/password-validator.js`, and `utils/rate-limiter.js` and confirm no control-flow change.

### Requirement 5: ESLint configuration

**User Story:** As a maintainer, I want the configs to cover every JavaScript file type and to state their intentional differences, so that new `.mjs` tests are linted and the exceptions are explained (D4, D6, D8).

#### Acceptance Criteria

1. THE rule block in all 8 configs SHALL apply to `['**/*.js', '**/*.mjs', '**/*.cjs']`.
2. THE test-globals block in all 8 configs SHALL apply to `['**/*.test.js', '**/*.jest.mjs', '**/tests/**/*.js', '**/tests/**/*.mjs']`.
3. ALL 8 configs SHALL add, after the rule block, `{ files: ['**/*.mjs'], languageOptions: { sourceType: 'module' } }` and `{ files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } }`.
4. THE `eqeqeq` rule in all 8 configs SHALL be `['error', 'always', { null: 'ignore' }]`.
5. THE 7 configs that use `export default` SHALL use `module.exports` instead, and Node SHALL print no `MODULE_TYPELESS_PACKAGE_JSON` warning when ESLint loads them.
6. THE configs of `cleanup-function` and `doc-indexer` SHALL set `'no-console': 'off'` in the rule block, with a header comment that states why and carries the `// >!` marker, following `s3-vectors-provisioner/eslint.config.js`.
7. THE System SHALL NOT change any other rule, option, or global, and SHALL NOT edit `src/static/public/js/password-validator.js` or `auth-function/utils/password-validator.js` for `eqeqeq`.
8. AFTER Commit 3, THE configs SHALL fall into three groups whose members are byte-identical within the group: `auth-function`, `read-function`, and the three layers; `cleanup-function` and `doc-indexer`; and `s3-vectors-provisioner` alone.

### Requirement 6: Hand fixes in deployed code (Commit 3)

**User Story:** As an operator, I want the findings that need judgment fixed without changing what the functions do, so that lint passes and runtime behavior is the same (D4, D10).

#### Acceptance Criteria

1. THE two `console` calls in `auth-function/index.js` (the Cognito trigger branch, lines 75 and 83 at `f7a8e31`) SHALL become `DebugAndLog.error(...)` with the message and stack and `DebugAndLog.warn(...)`, matching the existing calls in the same file, with no other change to that branch's control flow.
2. THE line `console.log(paramName)` in `doc-indexer/lib/index-builder.js` SHALL be removed and not converted.
3. Unused catch bindings in Deployed code SHALL become optional catch binding (`catch {`), and the same edit SHALL be applied to all four `xray-capture.js` copies.
4. Unused parameters that are part of a documented signature SHALL be renamed with a leading `_`, and their JSDoc `@param` names SHALL be renamed to match in the same edit.
5. Unused imports SHALL be removed. An unused binding whose initializer has a side effect SHALL keep the expression and drop only the binding.
6. THE dead `command` objects in the `checkBucketAccess` stubs (`read-function/models/s3-templates.js`, `models/s3-starters.js`) SHALL be removed with any import that becomes unused as a result, AND every `checkBucketAccess` stub SHALL still return `true`.
7. THE unused duplicate `logDiscoveryToolCall` in `read-function/services/documentation.js` SHALL be removed, AND `read-function/tests/unit/utils/json-rpc-router-discovery-logging.test.js` SHALL pass afterwards.
8. Edits in `read-function/utils/rate-limiter.js` and `auth-function/utils/window-calculator.js` SHALL leave each file's line count unchanged.
9. THE System SHALL NOT change log message content other than in Requirements 6.1 and 6.2, and SHALL NOT change any exported name, return value, thrown error, or control flow.
10. THE per-package test counts after Commit 3 SHALL equal the Baseline, and the Identical-copy groups SHALL still match within each group.

### Requirement 7: Hand fixes in test files (Commit 3)

**User Story:** As the owner, I want test files cleaned only where lint requires it, so that `CONTRIBUTING.md`'s "do not change tests" intent holds (D2).

#### Acceptance Criteria

1. THE System SHALL edit Test files only to remove unused variables, imports, and bindings, to rename unused parameters with a leading `_`, and to remove the stale `import/no-dynamic-require` and `global-require` directives in `read-function/tests/unit/models/doc-index-query-normalization.test.js`.
2. THE System SHALL NOT add, remove, or alter any `expect`, assertion, `describe`, `it`, `test`, hook, mock setup, or fast-check property, and SHALL keep every call whose binding it removes.
3. IF `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` exists, THEN its unused `toolsWithoutRegistry` binding SHALL be removed under the same rules.
4. THE System SHALL NOT add `eslint-disable` comments to satisfy a rule.
5. THE per-package test counts after Commit 3 SHALL equal the Baseline.

### Requirement 8: Lint scripts and a clean result

**User Story:** As a contributor, I want `npm run lint` to pass with no errors or warnings in every Lambda package, so that a failure always means new work broke the style (D9).

#### Acceptance Criteria

1. THE `lint` script in all 8 `package.json` files SHALL be `eslint . --max-warnings 0`, AND `lint:fix` SHALL stay `eslint . --fix`.
2. AFTER Commit 3, `npm run lint` SHALL exit 0 in every Lambda package, with no error and no warning, including with the generated `config/release-version.js` present.
3. THE `package.json` change SHALL touch only `scripts.lint`, and SHALL NOT change `package-lock.json`.

### Requirement 9: Build gate

**User Story:** As the owner, I want the build to fail when a Lambda package does not pass lint, so that the errors cannot come back (D9).

#### Acceptance Criteria

1. `application-infrastructure/buildspec.yml` SHALL run `npm run lint` in the function loop after `npm install --include=dev` and before `NODE_ENV=test npm test`, and in the layer loop after `npm ci --include=dev` and before `NODE_ENV=test npm test`.
2. EACH added line SHALL have a one-line comment saying the lint gate must stay before the tests.
3. A non-zero exit from `npm run lint` SHALL end the command block with a non-zero status, so the build fails at that package whether or not the CodeBuild shell stops on the first failing command.
4. THE buildspec diff SHALL consist only of those two commands and their comments.
5. THE System SHALL NOT change `buildspec-postdeploy.yml`.
6. THE implementer SHALL show, without writing a file, that `npm run lint`'s ESLint settings reject a tab-indented line and an unused `eslint-disable` directive, by piping each sample through `./node_modules/.bin/eslint --max-warnings 0 --stdin --stdin-filename <name>.js` in one package and confirming a non-zero exit.

### Requirement 10: Editor settings and blame history

**User Story:** As a contributor, I want my editor to use the same style and `git blame` to skip the mass reindent, so that new code matches and history stays useful (D5, D7).

#### Acceptance Criteria

1. THE repository root SHALL contain `.editorconfig` with exactly the content in PLAN.md Section 6 (`root = true` and one `[*.{js,mjs,cjs}]` section setting `indent_style = space`, `indent_size = 2`, `end_of_line = lf`, `charset = utf-8`, `trim_trailing_whitespace = true`, `insert_final_newline = true`).
2. THE repository root SHALL contain `.git-blame-ignore-revs` with one comment line naming this spec and one line holding the full SHA of Commit 1, and no other SHA.
3. `.gitignore` SHALL gain `!.editorconfig` and `!.git-blame-ignore-revs` beside the existing exceptions, AND `git check-ignore` SHALL report neither file as ignored.
4. WHEN `git blame --ignore-revs-file .git-blame-ignore-revs` runs on a converted file, THE lines changed only by Commit 1 SHALL be attributed to earlier commits.

### Requirement 11: Commit sequence and landing

**User Story:** As a reviewer, I want each kind of change in its own commit in a fixed order, kept unsquashed, so that the blame-ignore SHA stays valid and every change can be reviewed on its own (D5).

#### Acceptance Criteria

1. THE System SHALL land on `dev` as these commits, in this order: Commit 1 indent-only (Requirement 3); Commit 2 other auto-fixes (Requirement 4); Commit 3 configs and hand fixes (Requirements 5, 6, 7); Commit 4 lint scripts, Gate, `.editorconfig`, `.git-blame-ignore-revs`, `.gitignore`, and documentation (Requirements 8.1, 9, 10, 12); Commit 5 `CHANGELOG.md`, `VERIFICATION.md`, and this spec's documents (Requirements 2.4, 14, 15).
2. EACH commit message SHALL name this spec and say what kind of change the commit holds.
3. AFTER Commit 1 exists, THE System SHALL NOT amend, rebase, squash, or otherwise rewrite it, so that its SHA in `.git-blame-ignore-revs` stays valid.
4. EVERY commit SHALL be staged by explicit paths, and SHALL NOT include the owner's pre-existing uncommitted changes to `TODO.md` or to other spec directories. Commit 5 MAY include the owner's uncommitted `## v0.0.8 (unreleased)` heading block in `CHANGELOG.md`, because the new entry sits under it, but SHALL NOT include any other pre-existing uncommitted `CHANGELOG.md` change.
5. THE commits SHALL be merged into `test` with a merge that keeps them as separate commits (a fast-forward or a merge commit), never a squash.
6. Commit 5 SHALL be pushed to `dev` and SHALL NOT be merged into `test` by this spec, because it changes no deployed file.

### Requirement 12: Documentation

**User Story:** As a developer, I want the code style and the lint gate documented where I look for them, so that I can follow them without reading the configs (AGENTS.md section 9).

#### Acceptance Criteria

1. THE System SHALL add `docs/developer/code-style.md` covering: 2-space indentation and `.editorconfig`; running `npm run lint` and `npm run lint:fix` per package; the Build-stage Gate and where it runs; `git config blame.ignoreRevsFile .git-blame-ignore-revs`; the `== null` allowance; the `no-console` exceptions in `cleanup-function`, `doc-indexer`, and `s3-vectors-provisioner` and that API Lambdas use `DebugAndLog`; that `.mjs` and `.cjs` files are linted; and that the generated `config/release-version.js` is linted, so `write_release_version.py` must emit lint-clean output.
2. `docs/developer/README.md` SHALL link the new page under "Guides" in the existing format.
3. `ARCHITECTURE.md` "Build Pipeline" step 2 SHALL say that the Pre-build step lints and tests all Lambda functions and layers, and SHALL change nothing else in the file.
4. THE implementer SHALL confirm that `DEPLOYMENT.md`, `docs/admin-ops`, and `docs/end-user` describe nothing this change alters, and SHALL record that check in `VERIFICATION.md` instead of editing them.
5. THE System SHALL NOT edit `docs/developer/testing.md`, which `0-0-8-prune-tests-and-ensure-automation` owns.
6. ALL code and command examples SHALL name the language on the code fence and follow the repository's Markdown documentation standard, and every relative link added SHALL resolve.

### Requirement 13: Autonomous verification on the test stage

User story: As the owner, I want the implementing agent to verify the change on the test stage without asking me, so the spec can run end to end unattended.

Acceptance criteria:

1. The implementing agent SHALL be allowed, without asking, to commit to `dev`, merge `dev` into `test`, and push `dev` and `test` to the `origin` remote, to start a deployment of the test stage.
2. The agent SHALL use the variables in the repository's git-ignored `.env` file (for example `PROFILE`, `REGION`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`) to check resources and run tests, using read-only commands only: AWS CLI `describe-*`, `get-*`, and `list-*` calls, CloudWatch Logs reads, and HTTP GET, HEAD, or read-only MCP requests.
3. The agent SHALL be allowed to send requests to the test MCP endpoint (`MCP_ENDPOINT`) authenticated with `TEST_MCP_API_KEY`.
4. The agent SHALL NOT push to `beta`, `main`, or the `github` remote, force-push, rewrite published history, or run any AWS command that creates, changes, or deletes a resource.
5. The agent SHALL NOT write the value of `TEST_MCP_API_KEY` or any other `.env` value that is a secret into a file, commit, or log, and SHALL NOT print it to the console.
6. A check that needs a browser, a write action on a stage, or a stage other than test SHALL be written as a manual check for the owner in the spec's VERIFICATION.md and SHALL NOT block completion.

### Requirement 14: Test-stage checks

**User Story:** As the owner, I want evidence that the build gate ran and the reformatted functions still work on the test stage, so that the change is proven before it is promoted.

#### Acceptance Criteria

1. AFTER `test` is pushed, THE agent SHALL wait for the pipeline execution whose source revision is the pushed `test` commit and SHALL confirm that every stage of that execution succeeded, using `aws codepipeline list-pipeline-executions` and `get-pipeline-state`.
2. THE agent SHALL read the Build stage's CodeBuild log and confirm that `eslint . --max-warnings 0` ran once for each of the 8 Lambda packages, before that package's tests, and reported no problem.
3. THE agent SHALL confirm with `aws cloudformation describe-stacks` that `APPLICATION_STACK_NAME` is in `UPDATE_COMPLETE` with a last-updated time after the push, and with `aws lambda get-function-configuration` that the Read, Auth, Cleanup, and DocIndexer functions were updated after the push and report `State` `Active` and `LastUpdateStatus` `Successful`.
4. THE agent SHALL send read-only MCP requests to `MCP_ENDPOINT`: `server/discover` without a key, and `initialize`, `tools/list`, and at least two read-only `tools/call` requests with `TEST_MCP_API_KEY`, and SHALL confirm each returns a JSON-RPC result, not an error.
5. THE agent SHALL send an HTTP GET to `/mcp/auth/profile` on the host of `MCP_ENDPOINT` with a deliberately invalid bearer token, and SHALL confirm a 4xx JSON response, not a 5xx, as evidence the reformatted Auth function loads and its JWT validation path runs. The expected response is `401` with `{"error":"Unauthorized"}` (`auth-function/controllers/profile.js`).
6. THE agent SHALL read the Read and Auth functions' CloudWatch logs from the deploy time onward and confirm no `Runtime.ImportModuleError`, syntax error, or unhandled error that is new since the Baseline.
7. THE agent SHALL record each check's command (with secrets replaced by the variable name), time, and result in `VERIFICATION.md`.
8. THE agent SHALL record as manual owner checks in `VERIFICATION.md`, without blocking completion: the Cognito trigger log lines from Requirement 6.1, which need a sign-up; a DocIndexer and a Cleanup function run, unless a scheduled or stream-triggered run is already in the logs after the deploy; and promotion to `beta` and `prod`.
9. IF a check in Requirements 14.1 to 14.6 fails, THEN THE agent SHALL stop, SHALL NOT push again to `test` except to fix the failure with a new commit on `dev` merged into `test`, and SHALL record the finding in `VERIFICATION.md`.

### Requirement 15: Changelog

**User Story:** As a contributor or deployer, I want the changelog to say that Lambda packages must now pass lint in the build, so that a failed build is not a surprise.

#### Acceptance Criteria

1. IN the final task, THE implementer SHALL repeat the changelog version lookup, AND IF the newest heading is not `## v0.0.8 (unreleased)`, THEN THE implementer SHALL leave `CHANGELOG.md` unchanged and record that in `VERIFICATION.md` for the owner.
2. THE entry SHALL be added under `## v0.0.8 (unreleased)` only, in the category order of `.kiro/steering/changelog-convention-application.md`, and SHALL NOT change any dated section, intro text, or other entry.
3. THE entry SHALL state that every Lambda package is reformatted to 2-space indentation with no behavior change, that the Build stage now fails if `npm run lint` fails in any Lambda package, and that contributors should run `npm run lint` before pushing and may set `blame.ignoreRevsFile`; it SHALL link `docs/developer/code-style.md` and end with `[Spec: 0-0-8-lint-indent-and-code-style](.kiro/specs/0-0-8-lint-indent-and-code-style/)`.
4. THE entry SHALL NOT include an issue link, because this spec has no issue number.

### Requirement 16: Out of scope and follow-ups

**User Story:** As the owner, I want the boundaries stated, so that the folded and spun-off work is not mistaken for work in this spec (D3, D9, D10).

#### Acceptance Criteria

1. THE System SHALL NOT add lint for `src/static`, `postdeploy-scripts`, or `tests/postdeploy-verify`, SHALL NOT add a PostDeploy-stage lint step, and SHALL NOT fix `docs/developer/testing.md:26-32`; these belong to `0-0-8-prune-tests-and-ensure-automation` (D9).
2. THE System SHALL NOT implement the `atlantis-mcp:Allow=true` tag check in `checkBucketAccess`, change its docstrings, or change `S3ReadOnlyAccess` in `template.yml` (D10).
3. THE System SHALL NOT create, edit, or file any issue or spec for the follow-ups.
4. THE System SHALL NOT switch the 7 `sourceType: 'module'` configs' `.js` parsing to `commonjs`, add Prettier, or change log content beyond Requirements 6.1 and 6.2.
5. AT the end, THE implementer SHALL list the follow-up constraints for the owner in `VERIFICATION.md`: prune-tests keeps `npm run lint` before `npm test` in both loops; `0-0-8-rate-limit-record-shared-across-tiers` re-derives its line citations in `rate-limiter.js`; and new code in the other 0-0-8 specs uses 2-space indentation.
