# `npm run lint` fails because the Lambda code mixes tabs and spaces

> **Status**: Locked on 2026-12-10. Q1-Q10 answered, see D1-D10 in Section 9
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `f7a8e31` on 2026-12-10 (working tree has uncommitted edits to `CHANGELOG.md` and `TODO.md` only). Second and third passes on 2026-12-10, same commit

## 1. Summary

Five of the eight Lambda packages fail `npm run lint`. Almost every error is the `indent` rule: the shared ESLint config asks for 2 spaces, and 165 tracked JavaScript files use tabs. Lint is not run by any buildspec, so the red baseline blocks nothing, and it also checks nothing. This affects maintainers and every spec that wants lint as a check on new work.

The agreed fix (Section 9) converts the tab files to 2 spaces in its own commit, which changes whitespace only. That commit is listed in `.git-blame-ignore-revs`. A second commit applies the other auto-fixes. A third changes the configs (rules apply to `.mjs` and `.cjs`, `eqeqeq` allows `== null`, `no-console` is off in `cleanup-function` and `doc-indexer`) and makes about 70 hand fixes in deployed code, mostly unused variables and catch bindings. Then a JS-only `.editorconfig` is added, and `npm run lint` (with `--max-warnings 0`) runs before `npm test` in both build loops of `buildspec.yml`, so new work cannot bring the errors back. Scope is the 8 Lambda packages. Lint for the static site and the verifier, and the stale `docs/developer/testing.md` scripts, fold into `0-0-8-prune-tests-and-ensure-automation`. The unimplemented `checkBucketAccess` tag check, which lint surfaced, goes to a new separate issue (D10). This spec runs first in the 0-0-8 cascade, so its `buildspec.yml` change is one line per loop, which later specs can carry forward without conflict.

## 2. Assessment of the issue

Measurements below were taken on 2026-12-10 with ESLint 10.14.0 (installed in all 8 packages) and Node v24.15.0. Nothing was written. I used `eslint . -f json`, `eslint . --fix-dry-run -f json`, and an indent-only dry run (Section 3.3).

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | The same `eslint.config.js` is in all 8 Lambda packages, with the listed rules | **Partially confirmed** | 7 configs are byte-identical (md5 `21f49ab6…`). `s3-vectors-provisioner/eslint.config.js` differs on purpose: `module.exports`, `sourceType: 'commonjs'`, an extra `URL` global, and `'no-console': 'off'`, with a comment explaining why (`s3-vectors-provisioner/eslint.config.js:1-7`, `:34`). The rule list in the issue matches `read-function/eslint.config.js:25-41`. The issue leaves out `no-debugger`, `no-alert`, and `no-var` |
| 2 | ESLint 10.14.0 | **Confirmed** | `node_modules/eslint/package.json` in all 8 packages. `package.json` declares `^10.0.2` |
| 3 | `lint` and `lint:fix` scripts exist in each `package.json` | **Confirmed**, with one addition | All 8 Lambda packages have them. `src/static/package.json` has them too, but `src/static` has no `eslint.config.*`, so its `npm run lint` exits 2 ("couldn't find an eslint.config"). `tests/postdeploy-verify`, `tests/kiro-skills`, and `tests/postdeploy` have no lint script |
| 4 | Neither buildspec runs lint | **Confirmed** | `buildspec.yml:69-125` runs install, `npm test`, a production reinstall, and audit only. `buildspec-postdeploy.yml` `pre_build` runs tests and audit only |
| 5 | No `.editorconfig` | **Confirmed**, and it would be ignored by git if added | No file exists. `.gitignore:2` is `.*`, so `git check-ignore` matches both `.editorconfig` and `.git-blame-ignore-revs`. Each needs a `!` exception like the ones at `.gitignore:23-28` |
| 6 | Indent census per package (tab-only, space-only, mixed) | **Confirmed** in substance, counts moved | Tab-only files today: `read-function` 42, `auth-function` 67, `doc-indexer` 46, `cleanup-function` 4, `layers/doc-ai-common` 6, others 0, for a total of 165. That matches the issue's "about 165". Space-only files: 217, 3, 8, 2, 17, 8, 6, 7. The mixed files are `read-function/index.js` (9 tab lines, 80 space lines) plus four tab-indented ingress-guard tests from 0-0-7 that contain stray 1-space lines: `read-function/tests/unit/utils/ingress-guard.test.js`, `read-function/tests/unit/lambda/read-handler-ingress-guard.test.js`, `auth-function/tests/unit/ingress-guard.test.js:72-75`, and `auth-function/tests/unit/handler-ingress-guard.test.js` (added in `eff0197`) |
| 7 | The verifier is space-indented | **Confirmed** | `postdeploy-scripts/*.js`: 5 files, all space-only. `src/static` (17), `tests/postdeploy-verify` (21), `tests/postdeploy` (26), and `tests/kiro-skills` (2) are all space-only too |
| 8 | Lint results: `auth-function` 8697 errors, `read-function` 7318 problems | **Partially confirmed**, counts grew after 0-0-7 work | Today: `auth-function` 9129 errors (indent 9026, brace-style 66, no-unused-vars 21, eqeqeq 5, prefer-const 5, no-multiple-empty-lines 4, no-console 2). `read-function` 7866 errors and 2 warnings (indent 7195, no-trailing-spaces 399, no-unused-vars 90, brace-style 60, curly 51, quotes 44, no-multiple-empty-lines 16, prefer-const 5, eol-last 2, semi 2, import/no-dynamic-require 2). Same rule mix as the issue |
| 9 | The other five packages were not measured | **Now measured** | `doc-indexer` 7686 errors and 1 warning. `cleanup-function` 592 errors. `layers/doc-ai-common` 422 errors and 1 warning. `s3-vectors-provisioner`, `layers/tier-common`, and `layers/search-common` exit 0 |
| 10 | Left after `--fix`: auth 28, read 96, doc-indexer 42 | **Confirmed** (read is now 92) | auth 28 (no-unused-vars 21, eqeqeq 5, no-console 2). read 92 (no-unused-vars 90, import/no-dynamic-require 2). doc-indexer 42 (no-console 23, no-unused-vars 19). Newly measured: cleanup 10 (no-console 10), doc-ai-common 2 (no-unused-vars 2). Total 174. Of these, 75 are in deployed code and 99 in tests (Section 3.4) |
| 11 | `import/no-dynamic-require` and `global-require` are stale disable comments for a plugin that is not loaded | **Confirmed** | `read-function/tests/unit/models/doc-index-query-normalization.test.js:106` and `:115`: "Definition for rule 'import/no-dynamic-require' was not found" (error) and "Unused eslint-disable directive … 'global-require'" (warning). No package loads `eslint-plugin-import` |
| 12 | Kiro wrote tab-indented tests into `auth-function` during 0-0-7 | **Confirmed** | The ingress-guard tests from `eff0197` (2026-11-11) are tab-indented, with a few 1-space lines (claim 6) |
| 13 | A mechanical rewrite is whitespace-only, so `git diff -w --stat` shows no content change | **Not confirmed as worded** | `lint:fix` applies every fixable rule, not only `indent`. `brace-style` joins lines, `no-multiple-empty-lines` removes lines, `curly` adds braces, and `quotes`/`semi` change characters. 246 of those fixes would change line counts in 59 files. In addition, `--fix` removes unused `eslint-disable` directives (4 files). An indent-only pass **is** whitespace-only (Section 3.3), so the claim holds only if the mechanical step is split from the other fixes |
| 14 | `no-console` in the API Lambdas should become `DebugAndLog` | **Confirmed for `auth-function`**; the other cases are not API Lambdas | `auth-function/index.js:75`, `:83` (Cognito trigger branch). The file already imports `DebugAndLog` (`:23`). `cleanup-function` (10) and `doc-indexer` (23) do not depend on `@63klabs/cache-data` (their `package.json` `dependencies`), so `DebugAndLog` is not available to them without adding a dependency |
| 15 | Test counts for verification: Read 2268, Auth 511 | **Unverifiable by reading** | Not re-run in this pass. Decided (D2): the first implementation task runs `npm test` in each of the 8 packages before commit 1 and records the passed, failed, and skipped counts per package in the spec. Every later commit must reproduce them |

## 3. Current state

### 3.1 Config and where it came from

The config was written once in `09f07d7` (2026-02-25, "completed first set of tasks") and copied into each package by the multi-resource move `c5b2966` (2026-07-22). Later commits (`c832d22`, `0fda997`, `bce8425`) copied it into the new layers and functions. No commit records a decision to use tabs. The tab files follow whoever wrote each package, as the issue says.

Three properties of the config matter for this plan:

- **Only `**/*.js` gets rules.** The rule block is scoped to `files: ['**/*.js']` (`read-function/eslint.config.js:3`). ESLint 10 still lints `.mjs` and `.cjs` files by default, but with zero rules. `eslint --print-config tests/unit/utils/tool-catalog-revisions.test.jest.mjs` in `read-function` prints no rules. The workspace test rules say new tests are `*.jest.mjs`, so any such file added to a Lambda package would escape the style rules.
- **ESM syntax in CommonJS packages.** The 7 identical configs use `export default` (`:1`), and every Lambda `package.json` has no `type` field, so the packages are CommonJS. Node v24 loads the file anyway but prints `MODULE_TYPELESS_PACKAGE_JSON` ("Reparsing as ES module…") on every run. `s3-vectors-provisioner` already uses `module.exports` and prints nothing.
- **`sourceType: 'module'` for CommonJS code.** The 7 configs parse CommonJS as modules and declare `require` and `module` as globals (`:6`, `:14-16`). This works today and is outside this issue. `s3-vectors-provisioner` uses `sourceType: 'commonjs'`.

### 3.2 Generated and duplicated files in lint scope

- `config/release-version.js` is generated by `build-scripts/write_release_version.py` before the build loop (`buildspec.yml:58`) and is git-ignored (`.gitignore:21`). It is in lint scope and passes today (`module.exports = { releaseVersion: '0.0.7' };`). A lint gate makes the generator's output format part of the build contract.
- `xray-capture.js` is byte-identical in four places: `auth-function/utils`, `read-function/utils`, `doc-indexer/lib`, and `layers/doc-ai-common/nodejs` (md5 `e9bcc936…`). Each copy has the same two unused catch bindings (`:59`, `:108`). `layers/doc-ai-common/tests/unit/xray-capture-shared.test.js` checks how the layer sites `require` it. The fix must be applied to all four copies identically.
- `utils/ingress-guard.js` is byte-identical in `auth-function` and `read-function` (md5 `f3009aa2…`). CHANGELOG v0.0.7 calls it "one identical copy in each function". `auth-function` is tab-indented and `read-function` is space-indented, yet the guard files match, so both must stay identical after conversion.
- `auth-function/utils/password-validator.js` must stay "behaviorally identical" to `src/static/public/js/password-validator.js` (header comment, `static/public/js/password-validator.js:8-11`), and `src/static/tests/register/registration-validation.property.jest.mjs` checks this. Both copies use `== null` / `!= null` at the same five places (auth `:289`, `:291`, `:349`, `:351`, `:390`; static `:140`, `:142`, `:170`, `:172`, `:187`). Under `eqeqeq: always` these are the 5 auth errors. The static file says to bump `assetVersion` in `settings.json` when it changes.

### 3.3 Indent-only conversion is whitespace-only (verified)

I ran this dry run in every failing package:

```bash
./node_modules/.bin/eslint --no-config-lookup \
  --report-unused-disable-directives-severity off \
  --rule '{"indent":["error",2,{"SwitchCase":1}],"no-trailing-spaces":"error"}' \
  --fix-dry-run -f json .
```

| Package | Files changed | Files whose line count changes | Files with a non-whitespace change | Problems left |
|---------|---------------|--------------------------------|------------------------------------|---------------|
| `auth-function` | 69 | 0 | 0 | 0 |
| `read-function` | 74 | 0 | 0 | 2 (the stale `import/` directive, claim 11) |
| `doc-indexer` | 46 | 0 | 0 | 0 |
| `cleanup-function` | 4 | 0 | 0 | 0 |
| `layers/doc-ai-common` | 7 | 0 | 0 | 0 |

`--report-unused-disable-directives-severity off` is required. Without it, `--fix` removes unused disable comments (`read-function/tests/property/registry-completeness.property.test.js:145`, `doc-indexer/tests/property/versioning.property.test.js:212`, `layers/doc-ai-common/tests/unit/vector-store-s3.test.js:315`, `doc-index-query-normalization.test.js:106`, `:115`), and the commit is no longer whitespace-only. This pass keeps line numbers stable, which keeps the line citations in the later 0-0-8 issues valid (Section 4.2).

### 3.4 What needs judgment after auto-fix (deployed code)

| Package | Rule | Sites |
|---------|------|-------|
| `auth-function` | no-console 2 | `index.js:75` (`console.error` before re-throw to Cognito), `:83` (unhandled trigger source) |
| `auth-function` | eqeqeq 5 | `utils/password-validator.js` (3.2) |
| `auth-function` | no-unused-vars 9 | catch bindings: `controllers/voucher-redeem.js:74`, `index.js:134`, `utils/jwt-validator.js:57`, `:278`, `utils/xray-capture.js:59`, `:108`. Unused imports: `services/key-regenerate.js:17`, `services/voucher-redeem.js:18` (`DebugAndLog`). Unused arg: `services/voucher-redeem.js:48` (`code`) |
| `read-function` | no-unused-vars 18 | `options = {}` params documented "Reserved for future use": `models/github-api.js:24`, `:113`, `models/s3-starters.js:236`, `:399`, `models/s3-templates.js:402`, `:516`, `:702`, and `controllers/templates.js:397` (`opts`). Dead `command` objects in the `checkBucketAccess` stubs: `models/s3-templates.js:27`, `models/s3-starters.js:25`. A dead duplicate `logDiscoveryToolCall` in `services/documentation.js:271`; the live one is `utils/json-rpc-router.js:134`, called at `:442`. Unused `AWS` import: `services/validation.js:24`. In `utils/rate-limiter.js`: unused args `ttl` and `limitPerWindow` (`:295`), unused `isPublic` (`:412`), and a catch binding (`:439`). Plus `xray-capture.js` ×2 |
| `doc-indexer` | no-console 23 | Structured JSON logging: `index.js:19`, `:29`, `:50`, `lib/github-client.js:457`, `:487`, `lib/index-builder.js` (17 sites), `lib/settings.js:56`. One is a debug leftover: `lib/index-builder.js:145` `console.log(paramName)` logs the SSM parameter path of the GitHub token (path only, not the value), added in `16ec94c` |
| `doc-indexer` | no-unused-vars 9 | catch bindings ×4 (incl. `xray-capture.js` ×2), `lib/dynamo-writer.js:500` (`ttlTimestamp` arg), `lib/extractors/python.js:104` (`baseIndent` arg), `lib/index-builder.js:26` (`computeTtl`), `:192` (`ext`) |
| `cleanup-function` | no-console 10 | `index.js:101`-`:291`: `console.info`/`debug`/`warn`/`error` with structured objects. The function has no `dependencies` at all |
| `layers/doc-ai-common` | no-unused-vars 2 | `nodejs/xray-capture.js:59`, `:108` |

The other 99 judgment items are `no-unused-vars` in test files (auth 12, read 72, doc-indexer 10) plus the two stale directives in `read-function`.

The catch-binding errors appear because ESLint 9 changed the `no-unused-vars` default to `caughtErrors: 'all'`. The behavior-preserving fix is optional catch binding (`catch {`), which ES2019 allows and `ecmaVersion: 2022` parses.

## 4. Review

### 4.1 Security

- **No new trust boundary.** This change touches source formatting, ESLint configs, and one buildspec line per loop. No IAM, template, or runtime input path changes.
- **Formatting commits can hide code changes.** A 200-file diff is easy to rubber-stamp. Splitting the work into an indent-only commit (verifiable with `git diff -w` and an unchanged line count per file), an auto-fix commit, and a small hand-fix commit keeps any logic change reviewable. The blame-ignore entry must list only the indent-only commit. If it also listed the commits that change tokens, real changes would disappear from blame.
- **Security-sensitive files are in scope.** `utils/ingress-guard.js` (origin protection), `utils/jwt-validator.js`, `utils/password-validator.js`, and `utils/rate-limiter.js` all get reindented or hand-fixed. The fixes planned for these are catch bindings, unused args, and the `== null` rewrite. None of them changes control flow. Their existing tests are the guard, so the before and after test counts must match.
- **Log hygiene.** `doc-indexer/lib/index-builder.js:145` logs the token's SSM parameter path on every token fetch. It is low sensitivity (a path, not a secret), but it is a debug leftover that `no-console` correctly flags. Remove it, do not convert it. The `no-console` decision for `cleanup-function` must not hide what it logs: `index.js:145` logs `pk` for skipped records, which for an expired voucher is `VOUCHER#<code>` (`auth-function/models/voucher.js:71`). The code has expired by then (TTL deletion). This is a note only; this spec does not change log content.
- **`checkBucketAccess` is a stub that always returns `true`** (`models/s3-templates.js:25-34`, `models/s3-starters.js`, `models/s3-common.js:37-42`, with a TODO). The docstring says it checks the `atlantis-mcp:Allow=true` tag. Removing the unused `command` object keeps the current behavior; it must not be "fixed" here. The bucket list comes from operator configuration, so the exposure is limited. It is still a documented control that does not exist. Out of scope for this spec; it goes to a separate new issue (D10, Section 6 "Spin-offs").
- **Disclosure.** Nothing here is an exploitable weakness, so there is no concern about publishing the spec.

### 4.2 Software engineering

- **Option A (2 spaces) is the right style.** The config already says 2 spaces in all 8 packages. 268 tracked Lambda JS files are space-only against 165 tab-only, and every non-Lambda package (verifier, static site, test packages) is spaces. Option A needs no rule change. Option B rewrites about 268 Lambda files and every config, and the verifier and test packages would then differ from the Lambda code unless they are converted too. Option C keeps the inconsistency the issue is about, and the identical ingress-guard and xray-capture copies span tab and space packages, so C would force per-copy differences.
- **The mechanical step must be split** (claim 13 and Section 3.3). Use the indent-only command per package, then `lint:fix` for the rest, then hand fixes.
- **Line-number stability helps the later specs.** The `0-0-8-rate-limit-record-shared-across-tiers` issue cites `read-function/utils/rate-limiter.js` L247-L252, L401-L402, L432, and `auth-function/utils/window-calculator.js` L121-L127. The indent pass keeps every line number. The auto-fix pass leaves both files' line counts unchanged too: `rate-limiter.js` needs only `prefer-const` ×3 and `window-calculator.js` only `prefer-const` ×5. Hand fixes in `rate-limiter.js` (`:295`, `:412`, `:439`) can shift lines after `:412`. That spec should re-derive its citations anyway, but the plan should keep hand fixes in that file to in-place edits (rename to `_ttl` and `_limitPerWindow`, use `catch {`, and change `const isPublic = …` only if removing it keeps the line count, otherwise rename it `_isPublic`).
- **Unused "reserved" parameters.** The DAO `options = {}` and fetch `opts` parameters are part of a documented signature: the JSDoc has `@param {Object} options - Reserved for future use`, and cache-data calls fetch functions as `(connection, opts)`. Renaming to `_options` satisfies the config's `argsIgnorePattern: '^_'`. The documentation standard requires JSDoc `@param` names to match the signature, so the JSDoc must be renamed in the same edit. Removing the parameters would also work at runtime, but it changes the documented contract.
- **Dead code found by lint.** `services/documentation.js:271` `logDiscoveryToolCall` is a never-called duplicate of `utils/json-rpc-router.js:134`. The export comment at `:1326-1330` says the emitters are internal. No test references the `documentation.js` copy (grep of `read-function/tests`). Removing it is safe. Re-run `tests/unit/utils/json-rpc-router-discovery-logging.test.js` afterwards.
- **`eqeqeq` and the static mirror.** Decided (D6): `eqeqeq: ['error', 'always', { null: 'ignore' }]` in all 8 configs. Measured on 2026-12-10: this removes all 5 `eqeqeq` errors (all in `auth-function/utils/password-validator.js`) and leaves 0 `eqeqeq` findings in every package. No code changes, so the Lambda and static copies of `password-validator.js` stay textually identical and `src/static` is not touched. The option still rejects `==` against anything other than `null`.
- **`.mjs` and `.cjs` parsing (consequence of D8).** Extending the rule block's `files` to `.mjs` and `.cjs` applies that block's `sourceType` to them. Measured with a temporary config outside the repo: under `s3-vectors-provisioner`'s `sourceType: 'commonjs'`, an ESM `.mjs` file fails with "Parsing error: 'import' and 'export' may appear only with 'sourceType: module'". Under the 7 `sourceType: 'module'` configs, a CommonJS `.cjs` file parses, but as a module. Each config therefore needs two small blocks after the main one: `{ files: ['**/*.mjs'], languageOptions: { sourceType: 'module' } }` and `{ files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } }`. This changes parsing only, not rules.
- **The one `.mjs` file in scope.** `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` (from `ab0d61d`) gets 31 findings once the rules apply: 30 `no-trailing-spaces` (auto-fixable) and 1 `no-unused-vars` (`toolsWithoutRegistry`, `:19`). Jest never runs it (`read-function/jest.config.js:4` matches `**/tests/**/*.test.js` only), so fixing it does not change the test counts. Prune-tests may delete it; if that lands first, there is nothing to fix.
- **Tests that read source.** 20 test files call `readFileSync` on sources. The one whitespace-sensitive pattern found is `/^\s*(\/\/|\*|\/\*)/` in `read-function/tests/unit/architecture/no-hardcoded-revisions.test.js:64`, which accepts both tabs and spaces. The suites themselves are the final check.
- **Project rule conflict, resolved (D2).** `CONTRIBUTING.md:39-40` says "Do not disable tests. Do not change tests." The owner allows whitespace and unused-variable edits in test files, provided no assertion is added, removed, or altered, and the per-package test counts match the baseline before and after.
- **Docs.** No developer doc mentions lint or code style today (grep of `docs/`, `README.md`, `CONTRIBUTING.md`). Add a short "Code style and lint" section to `docs/developer/testing.md`, or a new `docs/developer/code-style.md` linked from `docs/developer/README.md`. It should say: 2 spaces, run `npm run lint` per package, lint runs in the Build stage, and how to configure `blame.ignoreRevsFile` locally. Add a CHANGELOG v0.0.8 entry.

### 4.3 Cloud engineering

- **Where the change lands.** The Build CodeBuild project only: `buildspec.yml` pre_build loops (`:69-98` functions, `:101-125` layers). No template, alias, layer version, or stack parameter changes. Reformatting changes every converted Lambda's code hash, so each affected function and layer publishes a new version on the next deploy. The Read function publishes one on every build already (`update_template_timestamp.py`). Layer versions for `doc-ai-common` change, and the functions that attach it pick them up. In PROD stages this goes through the normal gradual deployment with no behavior change. The rollout looks like a code deploy and needs no special handling.
- **Gate placement.** Lint takes about 1.6 s in `read-function`, the largest package. It needs dev dependencies, which exist between `npm install --include=dev` (`:79`) and `rm -rf … node_modules` (`:84`), and likewise in the layer loop (`:108`, `:113`). Running lint before `npm test` fails fast and keeps the per-package order "install, lint, test, prune, audit". The issue proposes after tests, which works but spends the full test run before failing on style. The generated `release-version.js` exists by then (`:58`) and passes lint.
- **Cascade with later 0-0-8 specs.** `0-0-8-prune-tests-and-ensure-automation` will restructure which stage runs which test packages, and `0-0-8-revive-postdeploy-tests` is folded into it (TODO.md). Keeping this spec's change to one added line in each existing loop, with a comment, gives those specs a small, obvious line to keep. Their PLAN.md should record "keep `npm run lint` before `npm test` in both loops". Do not touch `buildspec-postdeploy.yml` here, since prune-tests owns it. Lint for `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify`, including any PostDeploy-stage lint step, is folded into prune-tests (D3, D9).
- **CodeBuild runtime.** `nodejs: latest` (`buildspec.yml:14`). ESLint 10 needs Node ^20.19, ^22.13, or ≥24, so `latest` is fine. `.nvmrc` per package is unchanged.
- **Cost and quota.** About 10 s added per build across 8 packages. No AWS cost change.

## 5. Gaps and observations

- **The issue's verification step is wrong for `lint:fix`** (claim 13). The plan replaces it with the indent-only command (3.3) for the commit that `.git-blame-ignore-revs` lists.
- **`.gitignore:2` (`.*`) silently ignores both new dotfiles.** Without `!.editorconfig` and `!.git-blame-ignore-revs`, the files would exist only locally and the change would look done when it is not.
- **`.mjs` and `.cjs` files get no rules** (3.1). Only one exists in a Lambda package today: `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs`, which Jest never runs, and prune-tests may delete it. The gap still matters for new files.
- **`src/static` `npm run lint` is broken** (exit 2, no config). A trial config with the same rules plus browser globals finds 45 errors and 2 warnings, 17 left after `--fix`: `password-validator.js` `no-var` ×22 (auto-fixable) and `eqeqeq` ×5, plus 12 `no-unused-vars` in tests. Changing `public/js/password-validator.js` requires an `assetVersion` bump.
- **The verifier (`postdeploy-scripts/*.js`) has no lint setup.** With the `s3-vectors-provisioner` (CommonJS) config it shows 27 errors, 16 left after `--fix` (no-unused-vars 13, eqeqeq 3). Linting it needs ESLint installed somewhere it can run, but `tests/postdeploy-verify` has no ESLint dependency and pins exact versions. Borrowing a Lambda package's ESLint would break the per-resource isolation rule.
- **Markdown hard line breaks.** Three tracked `.md` files end lines with two spaces. An `.editorconfig` that sets `trim_trailing_whitespace` for `[*]` would damage them, so it is scoped to JS (D7).
- **Overlap with `0-0-8-pin-auth-page-cdn-script`** (planned in parallel; not edited here). That spec edits `src/static/public/{login,register,forgot-password,profile}/index.html` and may add a guard test under `src/static/tests`. It cites `src/static/tests/helpers/load-page.mjs:213`, `:255-257`. With D3 (Lambda packages only) and D6 (no edit to either `password-validator.js`), this spec writes nothing under `src/static`, so the two specs share no files. The sibling's PLAN.md (Section 4.2) still describes static-site lint scope as undecided here; it can now treat it as decided: not in this spec. The overlap moves to prune-tests, which now owns static-site lint (D9). When prune-tests adds `src/static/eslint.config.js`, the sibling's new guard test and `load-page.mjs` come under lint, and the unused `basename` import at `load-page.mjs:17` must be removed without shifting the sibling's cited lines if the sibling has not landed yet. Writing the sibling's new code with 2-space indentation keeps that later step whitespace-free.
- **Config variants after the decisions.** After commit 3 the 8 configs fall into three textual groups: `auth-function`, `read-function`, and the three layers (identical); `cleanup-function` and `doc-indexer` (identical to the first group except `'no-console': 'off'` with a `// >!` comment); and `s3-vectors-provisioner` (CommonJS, `URL` global, `no-console` off). The md5 check in Section 8 compares within each group.
- **Stale developer docs.** `docs/developer/testing.md:26-32` lists `npm run test:unit`, `test:integration`, and `test:performance`. No Lambda `package.json` defines them (scripts are `test`, `lint`, `lint:fix`). This belongs to prune-tests.
- **The steering example uses double quotes.** `.kiro/steering/atlantis-webapi-node-cache-data.md:99`, `:108` show `require("@63klabs/cache-data")`, which the `quotes` rule rejects. That is upstream platform guidance, so note it only.
- **Affected tests.** None should change in behavior. Expect whitespace changes in about 120 test files, unused-variable removals in about 30, and the stale directive fix in one. Baseline counts per package must be recorded before the change (claim 15).

## 6. Proposed approach

**Scope (D3).** The 8 Lambda packages under `application-infrastructure/src/lambda/`: `auth-function`, `read-function`, `doc-indexer`, `cleanup-function`, `s3-vectors-provisioner`, `layers/doc-ai-common`, `layers/tier-common`, and `layers/search-common`. Outside those packages, the change touches only the repository-root `.editorconfig`, `.git-blame-ignore-revs`, and `.gitignore`, one line per loop in `buildspec.yml`, and documentation. Nothing under `src/static`, `postdeploy-scripts`, `tests/`, or `buildspec-postdeploy.yml` changes. Lint for those parts belongs to `0-0-8-prune-tests-and-ensure-automation` (D9).

**Step 0: baseline (D2).** Run `npm test` in each of the 8 packages and record passed, failed, and skipped counts per package in the spec. Record the md5 of the identical copies: `xray-capture.js` ×4, `ingress-guard.js` ×2, and the 7 identical configs.

**Commit 1: indent only (D1, D5).** In each of `auth-function`, `read-function`, `doc-indexer`, `cleanup-function`, and `layers/doc-ai-common`, run the Section 3.3 command with `--fix` in place of `--fix-dry-run`. With `--no-config-lookup`, ESLint also lints `.mjs` files, so this pass covers `tool-catalog-revisions.test.jest.mjs` as well. Check per package: `git diff -w` is empty, `git diff --numstat` shows equal added and removed counts for every file, the identical copies still match each other, and the test counts match the baseline.

**Commit 2: other auto-fixes.** Run `npm run lint:fix` in each package with the current configs. This applies `brace-style`, `curly`, `quotes`, `semi`, `prefer-const`, `no-multiple-empty-lines`, and `eol-last`, and removes unused disable directives. Review the diff as a code change. Test counts must match the baseline.

**Commit 3: config and hand fixes.**

Configs, in all 8 packages:
- The rule block's `files` becomes `['**/*.js', '**/*.mjs', '**/*.cjs']`. The test-globals block's `files` becomes `['**/*.test.js', '**/*.jest.mjs', '**/tests/**/*.js', '**/tests/**/*.mjs']` (D8).
- Add two blocks after the rule block: `{ files: ['**/*.mjs'], languageOptions: { sourceType: 'module' } }` and `{ files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } }` (Section 4.2). Without them, `s3-vectors-provisioner` cannot parse an ESM `.mjs` file.
- `eqeqeq` becomes `['error', 'always', { null: 'ignore' }]` (D6). The `password-validator.js` code is not edited.
- The 7 ESM configs switch to `module.exports`, which matches `s3-vectors-provisioner` and stops the `MODULE_TYPELESS_PACKAGE_JSON` warning.
- `cleanup-function` and `doc-indexer` set `'no-console': 'off'`, with a header comment and `// >!` marker that explains why, following `s3-vectors-provisioner/eslint.config.js:1-6` (D4).
- No other rule changes.

Hand fixes in deployed code:
- `auth-function/index.js:75` becomes `DebugAndLog.error(...)` with the message and stack, matching `:128`. `:83` becomes `DebugAndLog.warn(...)`, matching `:122`. `DebugAndLog` is already imported (`:23`) (D4).
- Remove `doc-indexer/lib/index-builder.js:145` (`console.log(paramName)`).
- Catch bindings become `catch {`: all four `xray-capture.js` copies (`:59`, `:108`) with the same edit, plus `auth-function/controllers/voucher-redeem.js:74`, `auth-function/index.js:134`, `auth-function/utils/jwt-validator.js:57`, `:278`, `read-function/utils/rate-limiter.js:439`, and the `doc-indexer` sites.
- Reserved parameters become `_options` and `_opts`, and their JSDoc `@param` names are renamed to match (Section 3.4 sites). In `rate-limiter.js`, `:295` args become `_ttl` and `_limitPerWindow`, and `:412` becomes `_isPublic` unless removing it keeps the line count. Edits in `rate-limiter.js` and `window-calculator.js` stay in place so line numbers do not move (Section 4.2).
- Remove the unused imports: `DebugAndLog` in `auth-function/services/key-regenerate.js:17` and `services/voucher-redeem.js:18`, and `AWS` in `read-function/services/validation.js:24`. `services/voucher-redeem.js:48` `code` becomes `_code`.
- Remove the dead `command` objects in the `checkBucketAccess` stubs (`models/s3-templates.js:27`, `models/s3-starters.js:25`) and any import that becomes unused as a result. The stubs keep returning `true` (Section 4.1).
- Remove the dead `logDiscoveryToolCall` in `read-function/services/documentation.js:271`. Afterwards, run `tests/unit/utils/json-rpc-router-discovery-logging.test.js`.
- `doc-indexer`: for `computeTtl` (`index-builder.js:26`), `ext` (`:192`), `ttlTimestamp` (`dynamo-writer.js:500`), and `baseIndent` (`extractors/python.js:104`), remove the value if it is dead and prefix it with `_` if it is part of a signature.

Hand fixes in test files (D2):
- Remove the unused variables (auth 12, read 72, doc-indexer 10), plus `toolsWithoutRegistry` in `tool-catalog-revisions.test.jest.mjs:19` if the file still exists. Remove the stale `import/no-dynamic-require` and `global-require` directives in `doc-index-query-normalization.test.js:106`, `:115`. No assertion is added, removed, or altered.

**Commit 4: guardrails and docs.**
- `.editorconfig` at the repository root (D7):
  ```ini
  root = true

  [*.{js,mjs,cjs}]
  indent_style = space
  indent_size = 2
  end_of_line = lf
  charset = utf-8
  trim_trailing_whitespace = true
  insert_final_newline = true
  ```
- `.git-blame-ignore-revs` at the repository root, with one comment line naming this spec and commit 1's full SHA (D5). Add the SHA after commit 1 is on `dev`.
- `.gitignore`: add `!.editorconfig` and `!.git-blame-ignore-revs` next to the existing exceptions (`.gitignore:23-28`).
- The `lint` script in all 8 `package.json` files becomes `eslint . --max-warnings 0`. `lint:fix` is unchanged (D9).
- `buildspec.yml`: in both loops (functions `:69-98`, layers `:101-125`), add `npm run lint` after `npm install --include=dev` and before `NODE_ENV=test npm test`, with a one-line comment saying the lint gate must stay before the tests (D9).
- Docs: add `docs/developer/code-style.md` and link it from `docs/developer/README.md`. It covers 2-space indentation, `.editorconfig`, running `npm run lint` and `lint:fix` per package, the Build-stage gate, `git config blame.ignoreRevsFile .git-blame-ignore-revs`, the `== null` allowance, the `no-console` exceptions, and the fact that the generated `config/release-version.js` is linted, so `write_release_version.py` must emit lint-clean output. A separate page avoids `docs/developer/testing.md`, which prune-tests rewrites. In `ARCHITECTURE.md:940`, the Pre-build step becomes "Lint and test all Lambda functions and layers…". `DEPLOYMENT.md` needs no change, because it does not list the Build-stage steps. Add a CHANGELOG v0.0.8 entry for the lint gate (it changes the build, so contributors must know about it).

**Done when:** `npm run lint` (with `--max-warnings 0`) exits 0 in all 8 packages. Each package's test counts match the baseline. `git diff -w` for commit 1 is empty. The identical copies match within each group (Section 5). Nothing under `node_modules`, the lockfiles, `template.yml`, `src/static`, `tests/`, or `buildspec-postdeploy.yml` changes, and `buildspec.yml` changes only by the two gate lines and their comments.

**Sequencing.** This spec lands first in the 0-0-8 cascade, as one PR merged without squashing (the blame-ignore SHA must survive), before the other 0-0-8 specs branch. The other specs carry these constraints:
- `0-0-8-prune-tests-and-ensure-automation`: keep `npm run lint` before `npm test` in both `buildspec.yml` loops. It also takes the folded items in D9 (static-site and verifier lint, including a PostDeploy-stage lint step, and the stale `docs/developer/testing.md` scripts).
- `0-0-8-rate-limit-record-shared-across-tiers`: re-derive line citations in `rate-limiter.js` after this lands. Write new code in 2-space style.
- `0-0-8-pin-auth-page-cdn-script`: no shared files with this spec (Section 5). Write new code in 2-space style so that prune-tests' later static-site lint is whitespace-free.

**Spin-offs (D9, D10).** None is created by this spec. The user creates them:
- Folded into `0-0-8-prune-tests-and-ensure-automation` (D9): lint for `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify`, including a PostDeploy-stage lint step; and the stale `docs/developer/testing.md:26-32` scripts. That spec's PLAN.md should record both, plus the constraint to keep `npm run lint` before `npm test` in both `buildspec.yml` loops.
- New separate issue (D10): implement the `atlantis-mcp:Allow=true` bucket-tag check in `checkBucketAccess`, or correct its documentation. Facts for that issue, checked on 2026-12-10:
  - Three copies of the stub, all returning `true`: `read-function/models/s3-templates.js:25`, `models/s3-starters.js:23`, `models/s3-common.js:37`.
  - Callers: `s3-templates.js:416`, `:525`, `:711`; `s3-starters.js:249`, `:413`; `s3-agent-assets.js:236`, `:392` (through `S3Common`, with `// >!` comments that state the tag is checked).
  - Tests that encode the stub: `tests/unit/models/s3-common.test.js:61-87`, `tests/unit/models/s3-templates-dao.test.js:343-351`, `tests/integration/s3-integration.test.js:36-65`, and `tests/unit/models/s3-agent-assets-brownout.property.test.js` (mocks it; comments at `:28-41`, `:83-84`, `:133-135`).
  - IAM: `template.yml:2012-2022` (`S3ReadOnlyAccess`) already grants `s3:GetBucketTagging`, but on `arn:aws:s3:::*` with a `# TODO: Scope` comment. The new issue should scope that statement to the configured buckets in the same change.
  - The stub in `s3-templates.js` builds a `GetObjectTaggingCommand` with `Key: ''`, which is an object-tag call, not a bucket-tag call. The real check needs `GetBucketTagging`, a decision on fail-open or fail-closed when the call fails, and caching of the result.
  - Suggested name: `0-0-8-check-bucket-access-tag` if it targets v0.0.8, otherwise the version it targets. Suggested TODO.md line under `## 0-0-8` (or `## Future`): `- [ ] [check-bucket-access-tag](.kiro/specs/<version>-check-bucket-access-tag/ISSUE.md) - checkBucketAccess always returns true; the atlantis-mcp:Allow=true bucket tag it documents is never checked`.

**Alternatives not chosen:** Tabs, or a per-package style (D1). Excluding tests from lint, or turning `no-unused-vars` off for tests (D2). Including `src/static` or the verifier now (D3). Adding `@63klabs/cache-data` to `cleanup-function` and `doc-indexer`, or per-line disable comments (D4). A single `lint:fix` commit, which cannot be listed safely in `.git-blame-ignore-revs` and hides logic changes (D5). Rewriting `== null` in one or both `password-validator.js` copies (D6). A `[*]` `.editorconfig` (D7). Gating after `npm test`, or no gate (D9). Implementing the `checkBucketAccess` tag check here, folding it into prune-tests, a TODO.md line only, or only correcting its docstrings (D10). Prettier, which the issue rules out because the ESLint rules are the style definition.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Extend the rules to `.mjs`/`.cjs` in all 8 configs, with per-extension `sourceType` | Include (D8) | New tests are `*.jest.mjs` per the workspace rules and would get no rules otherwise. The `sourceType` blocks are needed for the CommonJS config | S | S |
| Convert the 7 ESM configs to `module.exports` | Include | Removes `MODULE_TYPELESS_PACKAGE_JSON` on every run, and matches the 8th config | S | S |
| Remove dead `logDiscoveryToolCall` copy in `documentation.js` | Include | Lint finding. A duplicate of the live emitter can drift and mislead | S | S |
| Remove `console.log(paramName)` in `doc-indexer` | Include | Debug leftover in a token fetch path | S | S |
| `.gitignore` exceptions for the two dotfiles | Include | Without them, the two new files are never committed | S | S |
| `lint` script with `--max-warnings 0` | Include (D9) | Keeps the baseline at exactly zero, including unused directives | S | S |
| Lint for `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify`, including a PostDeploy-stage lint step | Folded into `0-0-8-prune-tests-and-ensure-automation` (D9) | `src/static`'s `lint` script is broken today (no config). The verifier needs an ESLint dependency in a pinned test package. Prune-tests owns `buildspec-postdeploy.yml` | M | S |
| `docs/developer/testing.md:26-32` lists npm scripts that do not exist | Folded into `0-0-8-prune-tests-and-ensure-automation` (D9) | Stale doc in the test-automation spec's area | S | S |
| `checkBucketAccess` stubs always return `true` (`s3-templates.js`, `s3-starters.js`, `s3-common.js`) | Spin off, separate new issue (D10) | Documented tag control not implemented. Changes runtime behavior and IAM scope, so it needs its own owner and tests (Section 6 "Spin-offs") | M | M |
| `S3ReadOnlyAccess` in `template.yml:2012-2022` allows S3 reads on `arn:aws:s3:::*` (`# TODO: Scope`) | Note, carried into the D10 issue | Least-privilege gap in the same area as the tag check. Scoping it to the configured buckets belongs with that change | – | – |
| `sourceType: 'module'` for CommonJS `.js` in 7 configs | Note | Works today. Switching to `commonjs` is a parser change that could surface new findings | S | S |
| `cleanup-function` logs `VOUCHER#<code>` for expired vouchers | Note | Expired codes only, no change proposed here | S | S |
| Steering example uses double quotes | Note | Upstream platform guidance, do not edit | – | – |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A formatting commit hides a logic change | Split commits (D5). Commit 1 is checked with `git diff -w` empty and unchanged line counts. Only commit 1 goes in `.git-blame-ignore-revs` |
| The auto-fix (`curly`, `brace-style`) changes behavior | These fixes do not change semantics. Test counts must match the baseline after commit 2. Review the commit 2 diff as code |
| Test edits weaken a test (D2 allows test-file edits) | Only whitespace and unused-variable edits. No assertion added, removed, or altered. Per-package counts match the baseline (Step 0) |
| Identical copies drift (`xray-capture.js` ×4, `ingress-guard.js` ×2, configs in three groups) | Apply the same edit to every copy. Compare md5 within each group after each commit |
| `null: 'ignore'` lets a mistaken `== null` through | It only allows comparison with `null`, which also matches `undefined` by design. Every other loose comparison is still an error. The code-style doc states the allowance |
| `no-console` off in `cleanup-function` and `doc-indexer` lets new debug logging in unnoticed | The `// >!` comment states the reason. Reviewers check new `console` calls there for secrets, as with `s3-vectors-provisioner` |
| `DebugAndLog` changes the format of two Cognito trigger log lines in `auth-function` | Only the message text and structure change for these two lines. Checked 2026-12-10: none of the `FilterPattern` values in `template.yml` (`:2178`-`:2283`: `DOC_AI_USAGE`, `assist re-rank failed`, `DISCOVERY_SEARCH_EMPTY`, `INGRESS_UNVERIFIED`) matches them |
| Later 0-0-8 specs drop or move the lint line in `buildspec.yml` | One commented line per loop. Listed as a constraint for prune-tests in Section 6 |
| Merge conflicts with in-flight branches | This spec runs first in 0-0-8 (TODO.md order). Land it as one PR before the others branch. `git merge -Xignore-space-change` helps any late rebases |
| The blame SHA changes if the history is rewritten | The flow is merge-based (dev → test → beta → main, e.g. `b173f9a`). Add the SHA after commit 1 is on `dev`, and do not squash this PR |
| Gate fails on the generated `release-version.js` if the generator changes | It passes today. The code-style doc states that the generator output is linted |

## 9. Locked decisions

All locked on 2026-12-10 from the answers the user wrote in Section 10: D1-D9 in the second pass, D10 in the third. Each matches the recommendation given. The question text was removed from Section 10 when the plan was locked; the rationale is kept here.

| # | Decision | Rationale |
|---|----------|-----------|
| D1 (Q1) | **A.** 2 spaces everywhere. No change to the `indent` rule | The config already requires it. Moves the fewest files (165 tab files). Keeps the duplicated helpers byte-identical and matches every non-Lambda package |
| D2 (Q2) | **A.** Whitespace and unused-variable edits in test files are allowed, with no assertion added, removed, or altered. Proven by per-package test counts recorded before and after (claim 15, Step 0) | `CONTRIBUTING.md:39-40` protects test intent, and these edits leave every assertion unchanged |
| D3 (Q3) | **A.** Lint scope is the 8 Lambda packages only. `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify` go to `0-0-8-prune-tests-and-ensure-automation` | Keeps this spec mechanical and Build-stage only. Avoids editing `src/static` while `0-0-8-pin-auth-page-cdn-script` changes it. Prune-tests already owns the PostDeploy stage |
| D4 (Q4) | **A.** `auth-function/index.js:75`, `:83` use `DebugAndLog`. `cleanup-function` and `doc-indexer` set `'no-console': 'off'` with a `// >!` comment. Remove the debug line `doc-indexer/lib/index-builder.js:145` | Follows the `s3-vectors-provisioner` precedent. Keeps the structured JSON log formats. Adds no dependency |
| D5 (Q5) | **A.** Separate commits: indent-only, other auto-fixes, config and hand fixes, guardrails. A root `.git-blame-ignore-revs` (with `.gitignore` exception) lists only the indent commit. Document `blame.ignoreRevsFile` | The indent pass is verified whitespace-only and keeps line numbers (Section 3.3) |
| D6 (Q6) | **C.** `eqeqeq: ['error', 'always', { null: 'ignore' }]` in all 8 configs. No edit to either `password-validator.js` | Fixes all 5 errors (measured, Section 4.2) without making the mirrored copies differ or touching `src/static` |
| D7 (Q7) | **A.** Root `.editorconfig` for `[*.{js,mjs,cjs}]` only, with `.gitignore` exception (content in Section 6) | Matches the ESLint rules exactly. Cannot damage Markdown hard line breaks. Stays inside the issue's scope |
| D8 (Q8) | **A.** The rule block covers `**/*.js`, `**/*.mjs`, and `**/*.cjs` in all 8 configs. The test-globals block adds `**/*.jest.mjs` and `**/tests/**/*.mjs`. Per-extension `sourceType` blocks are added (Section 4.2, a consequence of this decision, not a rule change) | Closes the gap before prune-tests adds `.mjs` tests. The `sourceType` blocks are needed, because otherwise the CommonJS config cannot parse ESM `.mjs` |
| D9 (Q9) | **Gate A.** `npm run lint` in both `buildspec.yml` loops, after the dev install and before `NODE_ENV=test npm test`. The `lint` script becomes `eslint . --max-warnings 0`. **Spin-offs:** (1) lint for `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify`, with a PostDeploy-stage lint step, folds into `0-0-8-prune-tests-and-ensure-automation`. (3) The stale `docs/developer/testing.md` scripts fold into the same spec. (2) The answer "fold into named spec" named no spec for the `checkBucketAccess` item, so Q10 asked. See D10 |
| D10 (Q10) | **A.** The `checkBucketAccess` stub gap becomes a separate new issue and spec, with a TODO.md line. This spec only removes the dead `command` objects and keeps the stubs returning `true` | The fix changes runtime behavior and IAM scope, which neither this mechanical spec nor the test-automation spec should carry. None of the existing 0-0-8 specs covers S3 access control (checked: `prune-tests-and-ensure-automation`, `rate-limit-record-shared-across-tiers`, `version-scoped-rollback-alarms`, `upstream-alias-integration-report`, `pin-auth-page-cdn-script`, `revive-postdeploy-tests`). The gap is in a documented security control, so it needs its own owner and tests. Not created by this skill; facts for the new issue are in Section 6 "Spin-offs" | Fail-fast. One commented line per loop is easy for prune-tests to keep. `--max-warnings 0` keeps the baseline at zero |

## 10. Open questions and recommendations

No open questions. Q1-Q10 are answered and recorded as D1-D10 in Section 9.
