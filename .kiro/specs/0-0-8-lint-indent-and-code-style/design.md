# Design Document

## Overview

This design makes `npm run lint` pass in all 8 Lambda packages and adds it to the Build stage, without changing runtime behavior. The work is five commits on `dev`: a whitespace-only reindent, the remaining ESLint auto-fixes, the config changes and hand fixes, the guardrails and documentation, and a final record commit with the changelog entry. The change is then verified on the test stage with read-only checks.

[requirements.md](requirements.md) says what must be true. [PLAN.md](PLAN.md) holds the measurements and the locked decisions D1 to D10. This document says exactly what changes in each file, how each step is checked, and in what order.

### Design principles

1. **Prove each commit before making it.** Every commit is created only after its checks pass on the working tree, so no commit is amended and the Commit 1 SHA never changes.
2. **Whitespace first, tokens second, judgment last.** Each later step has a smaller diff and gets a closer review.
3. **The test counts are the contract.** Every package's Jest totals match the Baseline after Commits 1, 2, and 3 (D2).
4. **One edit, every copy.** A change to a file in an Identical-copy group is made to every copy, and md5 sums are compared after each commit.
5. **Read-only on AWS.** The only actions with effects outside the repository are `git push origin dev` and the fast-forward of `test` (Requirement 13.1).

### What is not designed here

Static-site and verifier lint, a PostDeploy-stage lint step, and the stale `docs/developer/testing.md` scripts belong to `0-0-8-prune-tests-and-ensure-automation` (D9). The `checkBucketAccess` tag check belongs to `0-0-8-check-bucket-access-tag` (D10). Promotion to `beta` and `prod` is left to the owner.

## Architecture

### Where the change lands

The change affects the Build CodeBuild project (`application-infrastructure/buildspec.yml` pre_build loops) and the code of each Lambda package. No template, parameter, alias, IAM, or stack boundary changes. Reformatting changes each converted package's code hash, so the next deploy publishes new function and layer versions. That is an ordinary code deploy.

```mermaid
flowchart LR
    subgraph Loop["buildspec.yml pre_build: per package (functions loop and layers loop)"]
        I[npm install --include=dev<br/>or npm ci --include=dev] --> L[npm run lint<br/>eslint . --max-warnings 0<br/>NEW]
        L --> T[NODE_ENV=test npm test]
        T --> P[rm -rf tests ... node_modules<br/>npm install/ci --omit=dev]
        P --> A[npm audit fix / npm audit]
    end
    L -- any error or warning --> F[Build fails before tests]
```

`write_release_version.py` runs before both loops (`buildspec.yml:58`), so the generated `config/release-version.js` exists when lint runs. It is one line, `module.exports = { releaseVersion: '<version>' };`, and passes lint.

### Commit flow

```mermaid
sequenceDiagram
    participant WT as Working tree
    participant D as dev (local)
    participant OD as origin/dev
    participant OT as origin/test
    participant CP as Test-stage pipeline

    WT->>WT: Baseline (tests, lint, md5)
    WT->>D: Commit 1 indent-only (after checks)
    WT->>D: Commit 2 other auto-fixes (after checks)
    WT->>D: Commit 3 configs + hand fixes (after checks)
    WT->>D: Commit 4 scripts, gate, dotfiles, docs (after checks, SHA of Commit 1 in .git-blame-ignore-revs)
    D->>OD: git push origin dev
    D->>OT: git push origin dev:test (fast-forward only)
    OT->>CP: Source, Build (lint gate), Deploy, PostDeploy
    CP-->>WT: Read-only checks V1 to V6, VERIFICATION.md
    WT->>D: Commit 5 CHANGELOG.md, VERIFICATION.md, spec docs
    D->>OD: git push origin dev (not merged to test)
```

## Conventions used in every step

Paths are relative to the repository root. `LAMBDA=application-infrastructure/src/lambda`. The package list in loop order is:

```bash
PKGS="auth-function read-function doc-indexer cleanup-function s3-vectors-provisioner layers/doc-ai-common layers/tier-common layers/search-common"
TAB_PKGS="auth-function read-function doc-indexer cleanup-function layers/doc-ai-common"
```

Each tool call that runs a command starts a new shell, so every command block sets these again. Run test suites with `timeout`, and check `ps aux | grep jest | grep -v grep` is empty before and after a run (workspace test-execution rules).

## Components and Interfaces

### 1. Baseline (Requirement 2)

Run from the repository root before any edit:

```bash
set -o pipefail
LAMBDA=application-infrastructure/src/lambda
PKGS="auth-function read-function doc-indexer cleanup-function s3-vectors-provisioner layers/doc-ai-common layers/tier-common layers/search-common"
git rev-parse --short HEAD
for p in $PKGS; do
  ( cd "$LAMBDA/$p" && NODE_ENV=test timeout 900s npm test 2>&1 | grep -E '^(Test Suites|Tests):' )
  echo "$p exit=$?"
done
```

```bash
LAMBDA=application-infrastructure/src/lambda
PKGS="auth-function read-function doc-indexer cleanup-function s3-vectors-provisioner layers/doc-ai-common layers/tier-common layers/search-common"
for p in $PKGS; do
  ( cd "$LAMBDA/$p" && timeout 300s ./node_modules/.bin/eslint . -f json 2>/dev/null |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(process.argv[1],"errors",r.reduce((a,f)=>a+f.errorCount,0),"warnings",r.reduce((a,f)=>a+f.warningCount,0))})' "$p" )
done
cd "$LAMBDA"
md5sum auth-function/utils/xray-capture.js read-function/utils/xray-capture.js doc-indexer/lib/xray-capture.js layers/doc-ai-common/nodejs/xray-capture.js
md5sum auth-function/utils/ingress-guard.js read-function/utils/ingress-guard.js
md5sum */eslint.config.js layers/*/eslint.config.js
```

Indicative values, measured while writing this spec on 2026-12-11 at `dev` `f7a8e31` (the implementer records the real Baseline in Task 1):

| Package | Suites | Tests (passed / skipped / total) | Lint errors | Jest time |
|---------|--------|----------------------------------|-------------|-----------|
| `auth-function` | 45 passed | 559 / 0 / 559 | 9129 | about 21 s |
| `read-function` | 194 passed, 6 skipped | 2355 / 115 / 2470 | 7866 (+2 warnings, PLAN) | about 23 s |
| `doc-indexer` | 36 passed | 561 / 0 / 561 | 7686 (+1 warning, PLAN) | about 2 s |
| `cleanup-function` | 2 passed | 18 / 0 / 18 | 592 (PLAN) | about 1 s |
| `s3-vectors-provisioner` | 2 passed | 36 / 0 / 36 | 0 | under 1 s |
| `layers/doc-ai-common` | 12 passed | 247 / 0 / 247 | 422 (+1 warning, PLAN) | about 2 s |
| `layers/tier-common` | 2 passed | 169 / 0 / 169 | 0 | about 1 s |
| `layers/search-common` | 3 passed | 40 / 0 / 40 | 0 | about 1 s |

The ISSUE's figures (Read 2268, Auth 511) are out of date. Compare against the recorded Baseline only.

The Baseline section of `VERIFICATION.md` holds: the commit, the date, the table above with real values, the lint counts, and the md5 sums per group. Pre-change config md5: 7 configs `21f49ab63feb51f1a5652efd28257269`, `s3-vectors-provisioner` `8b37e9227789358f04e7219cba81b973`.

### 2. Commit 1: indent-only (Requirement 3)

Run in each Tab package:

```bash
LAMBDA=application-infrastructure/src/lambda
TAB_PKGS="auth-function read-function doc-indexer cleanup-function layers/doc-ai-common"
for p in $TAB_PKGS; do
  ( cd "$LAMBDA/$p" && timeout 300s ./node_modules/.bin/eslint --no-config-lookup \
      --report-unused-disable-directives-severity off \
      --rule '{"indent":["error",2,{"SwitchCase":1}],"no-trailing-spaces":"error"}' \
      --fix . ; echo "$p eslint exit=$?" )
done
```

`read-function` exits 1 because of the two stale `import/` directive errors (PLAN.md claim 11). That is expected; the fixes are still written. Any other remaining problem is not expected and must be investigated before continuing.

With `--no-config-lookup`, ESLint's defaults apply: `.js` and `.mjs` are linted, `node_modules` is ignored. The pass therefore also fixes the 30 trailing spaces in `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs`. It also touches the git-ignored `config/release-version.js` files only if they need it; they do not (one line, no indentation), and they are never staged.

Checks before committing:

```bash
LAMBDA=application-infrastructure/src/lambda
# 1. No non-whitespace change (expect 0)
git diff -w -U0 -- "$LAMBDA" | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' | wc -l
# 2. Every changed file keeps its line count (expect no output, exit 0)
git diff --numstat -- "$LAMBDA" | awk '$1 != $2 { bad=1; print "line count changed:", $3 } END { exit bad }'
# 3. Only tracked files under the Lambda packages changed
git status --short -- "$LAMBDA"
```

Then the dry-run of the same command reports nothing except the `read-function` directive errors, the md5 groups still match (Component 1 commands), and the test counts equal the Baseline. Expected changed-file counts from PLAN.md Section 3.3: 69, 74, 46, 4, 7.

Stage and commit by path only:

```bash
git add -u -- application-infrastructure/src/lambda
git diff --cached --stat | tail -1
git commit -m "0-0-8-lint-indent-and-code-style: commit 1, reindent Lambda packages from tabs to 2 spaces (whitespace only)"
git rev-parse HEAD   # record the full SHA for .git-blame-ignore-revs
```

`git add -u -- <path>` stages only tracked files under that path, so the owner's uncommitted `CHANGELOG.md`, `TODO.md`, and spec edits stay unstaged.

### 3. Commit 2: other auto-fixes (Requirement 4)

```bash
LAMBDA=application-infrastructure/src/lambda
PKGS="auth-function read-function doc-indexer cleanup-function s3-vectors-provisioner layers/doc-ai-common layers/tier-common layers/search-common"
for p in $PKGS; do ( cd "$LAMBDA/$p" && timeout 300s npm run lint:fix >/dev/null 2>&1; echo "$p lint:fix exit=$?" ); done
git diff --stat -- "$LAMBDA" | tail -1
```

`lint:fix` exits 1 in the packages that still have unfixable findings. That is expected. The current configs apply rules to `**/*.js` only, so the `.mjs` file is not touched here. The command also removes unused `eslint-disable` directives (PLAN.md lists 4 files).

Review the whole diff as code. Read the diff of `utils/ingress-guard.js` (both copies), `utils/jwt-validator.js`, `utils/password-validator.js`, and `utils/rate-limiter.js` line by line and confirm no control-flow change. `rate-limiter.js` and `window-calculator.js` should change only by `prefer-const` (line count unchanged). Run the md5 group check and the test counts, then:

```bash
git add -u -- application-infrastructure/src/lambda
git commit -m "0-0-8-lint-indent-and-code-style: commit 2, apply remaining ESLint auto-fixes (brace-style, curly, quotes, semi, prefer-const, blank lines, unused directives)"
```

### 4. Commit 3, part A: ESLint configs (Requirement 5)

Three groups, each byte-identical within the group.

**Group A** (`auth-function`, `read-function`, `layers/doc-ai-common`, `layers/tier-common`, `layers/search-common`). Full target text:

```javascript
module.exports = [
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        exports: 'writable',
        module: 'writable',
        require: 'readonly',
        global: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setImmediate: 'readonly',
        clearImmediate: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'error',
      'no-debugger': 'error',
      'no-alert': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
      'curly': ['error', 'all'],
      'brace-style': ['error', '1tbs'],
      'indent': ['error', 2, { SwitchCase: 1 }],
      'quotes': ['error', 'single', { avoidEscape: true }],
      'semi': ['error', 'always'],
      'no-trailing-spaces': 'error',
      'eol-last': ['error', 'always'],
      'no-multiple-empty-lines': ['error', { max: 1, maxEOF: 0 }]
    }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { sourceType: 'module' }
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' }
  },
  {
    files: ['**/*.test.js', '**/*.jest.mjs', '**/tests/**/*.js', '**/tests/**/*.mjs'],
    languageOptions: {
      globals: {
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        jest: 'readonly'
      }
    },
    rules: {
      'no-console': 'off'
    }
  }
];
```

Compared with today, only these change: `export default` becomes `module.exports =`; the rule block's `files`; `eqeqeq`; the two `sourceType` blocks; the test block's `files`. The `.js` parsing stays `sourceType: 'module'` (PLAN.md Section 7, note only).

**Group B** (`cleanup-function`, `doc-indexer`). Group A text with `'no-console': 'off'` in the rule block and this header above `module.exports`:

```javascript
// Flat ESLint config for the cleanup-function and doc-indexer Lambda packages.
// Same as the other Lambda configs, with one intentional difference:
//   - 'no-console': 'off' because these functions have no cache-data/DebugAndLog
//     dependency and log structured JSON through console so their runs are
//     observable in CloudWatch. Review new console calls for secrets. // >!
```

**Group C** (`s3-vectors-provisioner`). Keep its header, `module.exports`, `sourceType: 'commonjs'`, `URL` global, and `'no-console': 'off'`. Apply the same `files` changes, `eqeqeq`, and the two `sourceType` blocks. Its `.mjs` block is what lets it parse an ESM `.mjs` file (PLAN.md Section 4.2).

Checks: `node -e "require('./eslint.config.js')"` in each package loads without error; running ESLint prints no `MODULE_TYPELESS_PACKAGE_JSON`; `eslint --print-config tests/unit/utils/tool-catalog-revisions.test.jest.mjs` in `read-function` now shows the rules; md5 sums match within each group.

After the config change, run `npm run lint:fix` once more in each package. The only file newly in scope is the `.mjs` test, so this is expected to change nothing; any change it makes belongs to Commit 3.

### 5. Commit 3, part B: hand fixes in Deployed code (Requirement 6)

Locate each finding from `eslint . -f json` output after part A, not from PLAN.md line numbers, because Commit 2 moves lines in 59 files. Apply these rules:

| Finding | Fix |
|---------|-----|
| `auth-function/index.js` `console.error('Post-Confirmation trigger error:', error)` | `DebugAndLog.error(\`Post-Confirmation trigger error: ${error.message}\`, error.stack);` (same shape as the handler's existing `Unhandled error` call). The `throw error;` and its `// >!` comment stay |
| `auth-function/index.js` `console.log(\`Unhandled Cognito trigger source: ...\`)` | `DebugAndLog.warn(\`Unhandled Cognito trigger source: ${event.triggerSource}\`);` (same level as the existing `Unrecognized event type` call). `return event;` stays |
| `doc-indexer/lib/index-builder.js` `console.log(paramName);` | Delete the line. `paramName` stays, since the next lines use it |
| Unused catch binding | `catch {` (optional catch binding). Same edit in all four `xray-capture.js` copies |
| Unused documented parameter (`options`, `opts`, `code`, `ttl`, `limitPerWindow`, `ttlTimestamp`, `baseIndent`) | Prefix with `_` and rename the JSDoc `@param` to match. Rename `@param {Object} options - Reserved for future use` to `@param {Object} _options - Reserved for future use`, and likewise for the others |
| Unused import (`DebugAndLog` in `auth-function/services/key-regenerate.js` and `services/voucher-redeem.js`, `AWS` in `read-function/services/validation.js`, `computeTtl` in `doc-indexer/lib/index-builder.js`) | Remove the name from the `require` destructure, or the whole `require` line if nothing is left |
| Dead local with a side-effect-free initializer (`ext` in `doc-indexer/lib/index-builder.js` `getExtractor`) | Delete the declaration |
| `read-function/utils/rate-limiter.js` `const isPublic = ...` | Rename to `_isPublic` (keeps the line count; Deviations, item 3) |
| Dead `command` object in `checkBucketAccess` (`read-function/models/s3-templates.js`, `models/s3-starters.js`) | Delete the `const command = new ...({ ... });` statement. Keep the comments, the `try`, `return true;`, and the `catch` as they are. Remove `GetObjectTaggingCommand` (or the equivalent import) from the `require` only if nothing else in the file uses it |
| Dead `logDiscoveryToolCall` in `read-function/services/documentation.js` | Delete the function and its JSDoc. Confirm with `grep -rn logDiscoveryToolCall read-function --include=*.js --exclude-dir=node_modules` that only `utils/json-rpc-router.js` (definition and call) and its tests remain, and that the `module.exports` of `documentation.js` never listed it |

Rules for anything else lint reports in Deployed code: keep every call and expression with a side effect, keep exported names and return values, and do not add `eslint-disable` comments. If a finding cannot be fixed under these rules, stop and record it in `VERIFICATION.md` (Error handling).

`rate-limiter.js` and `window-calculator.js` must keep their line counts. Check with `wc -l` before and after.

Checks: `read-function/tests/unit/utils/json-rpc-router-discovery-logging.test.js` passes when run alone (`NODE_ENV=test timeout 300s ./node_modules/.bin/jest tests/unit/utils/json-rpc-router-discovery-logging.test.js`), and the `checkBucketAccess` tests named in PLAN.md Section 6 ("Spin-offs") still pass.

### 6. Commit 3, part C: hand fixes in Test files (Requirement 7)

About 99 findings: `no-unused-vars` in `auth-function` (12), `read-function` (72), and `doc-indexer` (10), the `toolsWithoutRegistry` binding in the `.mjs` test, and whatever remains of the two stale directives in `read-function/tests/unit/models/doc-index-query-normalization.test.js` after Commit 2.

| Finding | Fix |
|---------|-----|
| Unused import or `require` destructure name | Remove the name |
| Unused `const x = await f(...)` or `const x = f(...)` | Keep the call as an expression statement (`await f(...);`), drop the binding |
| Unused destructured value from a call | Drop the name from the pattern, keep the call |
| Unused callback or mock parameter | Prefix with `_` |
| Unused catch binding | `catch {` |
| Stale `// eslint-disable-next-line import/no-dynamic-require` and `global-require` | Delete the comment line or remove the unknown rule name from it |

Never touch an `expect`, `describe`, `it`, `test`, hook, `jest.mock`, `jest.spyOn`, or fast-check property line, except to remove a binding name as above. Before committing, run this check, which lists added or removed lines that mention assertion or structure keywords so they can be reviewed one by one:

```bash
git diff -U0 -- application-infrastructure/src/lambda | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' |
  grep -E '\b(expect|describe|it|test|beforeEach|afterEach|beforeAll|afterAll|fc\.assert|fc\.property|jest\.mock|jest\.spyOn)\(' || echo "none"
```

Every line it prints must be a binding removal that keeps the call. Then `npm run lint` exits 0 in all 8 packages, the test counts equal the Baseline, the md5 groups match, and:

```bash
git add -u -- application-infrastructure/src/lambda
git commit -m "0-0-8-lint-indent-and-code-style: commit 3, ESLint config updates (mjs/cjs, eqeqeq null, no-console exceptions, module.exports) and hand fixes for unused variables and console calls"
```

Commit 3 has to change the config and the code together, because the `eqeqeq` and `no-console` findings disappear only with the config change.

### 7. Commit 4: scripts, gate, dotfiles, documentation (Requirements 8, 9, 10, 12)

**`package.json`, all 8.** `"lint": "eslint ."` becomes `"lint": "eslint . --max-warnings 0"`. Edit the one line with `str_replace`, not `npm pkg set`, so the file's formatting and key order stay as they are. `package-lock.json` is not touched.

**`application-infrastructure/buildspec.yml`.** Function loop:

```yaml
          # Install dev so we can run tests, but we will remove dev dependencies later
          npm install --include=dev
          # Lint gate (0-0-8-lint-indent-and-code-style): keep before the tests so style errors fail fast
          npm run lint || exit 1
          # Run Test under test environment
          NODE_ENV=test npm test
```

Layer loop:

```yaml
              # Install dev so we can run tests, but we will remove dev dependencies later
              npm ci --include=dev
              # Lint gate (0-0-8-lint-indent-and-code-style): keep before the tests so style errors fail fast
              npm run lint || exit 1
              # Run Test under test environment
              NODE_ENV=test npm test
```

Each loop is one multi-line command entry (`- |`). CodeBuild fails the phase when a command entry exits non-zero. I could not confirm from the CodeBuild documentation whether a failing command in the middle of a multi-line entry stops the entry, so `|| exit 1` makes the entry exit non-zero at the failing package either way (Requirement 9.3, Deviations item 5). Whether the existing mid-block `NODE_ENV=test npm test` fails the build on its own is outside this spec and is recorded as a follow-up for prune-tests.

Check: `git diff application-infrastructure/buildspec.yml` shows exactly 4 added lines and no removed line; `python3 -c "import yaml; yaml.safe_load(open('application-infrastructure/buildspec.yml'))"` parses. A local dry run of the gate shell logic, without CodeBuild: `bash -c 'for p in a b; do false || exit 1; echo "not reached"; done'; echo "exit=$?"` prints `exit=1`.

**Gate proof without writing a file (Requirement 9.6).** In `auth-function`:

```bash
printf 'if (true) {\n\tmodule.exports = 1;\n}\n' | ./node_modules/.bin/eslint --max-warnings 0 --stdin --stdin-filename gate-probe.js; echo "exit=$?"
printf '// eslint-disable-next-line no-console\nmodule.exports = 1;\n' | ./node_modules/.bin/eslint --max-warnings 0 --stdin --stdin-filename gate-probe.js; echo "exit=$?"
```

Both must exit 1: the first with an `indent` error, the second with "Unused eslint-disable directive" and "ESLint found too many warnings (maximum: 0)". Both were confirmed while writing this design.

**`.editorconfig`** (repository root), exactly:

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

**`.git-blame-ignore-revs`** (repository root):

```text
# 0-0-8-lint-indent-and-code-style: reindent Lambda packages from tabs to 2 spaces (whitespace only)
<full 40-character SHA of Commit 1>
```

**`.gitignore`.** Add two lines after `!.config.kiro` in the `# Exceptions` block:

```text
!.editorconfig
!.git-blame-ignore-revs
```

Check: `git check-ignore -v .editorconfig .git-blame-ignore-revs` prints nothing and exits 1. Check blame on a file Commit 1 reindented, with `C1` set to the full SHA of Commit 1:

```bash
F=application-infrastructure/src/lambda/cleanup-function/index.js
git blame -l -- "$F" | grep -c "^$C1"                                               # greater than 0
git blame -l --ignore-revs-file .git-blame-ignore-revs -- "$F" | grep -c "^$C1"     # 0
```

**`docs/developer/code-style.md`** (new). Outline:

1. Title "Code style and lint", one-paragraph purpose: the ESLint config in each Lambda package is the style definition; there is no Prettier.
2. "Style": 2-space indentation (`SwitchCase: 1`), single quotes, semicolons, `1tbs` braces, `curly: all`, `prefer-const`, `eqeqeq` with the `== null` allowance (matches both `null` and `undefined`; every other loose comparison is an error), no trailing spaces, final newline. Rules apply to `.js`, `.mjs`, and `.cjs`.
3. "Editor settings": the root `.editorconfig` covers JavaScript files only; Markdown and YAML are not affected.
4. "Running lint": `npm run lint` and `npm run lint:fix` in a package directory, with a `bash` example; `--max-warnings 0` means a warning, such as an unused `eslint-disable` comment, fails too.
5. "Build gate": the Build stage runs `npm run lint` in every function and layer before its tests (`application-infrastructure/buildspec.yml`); a failure stops the build. The static site, the verifier, and `application-infrastructure/tests/` packages are not linted yet.
6. "Logging": API Lambdas log through `DebugAndLog` (link `.kiro/steering/atlantis-webapi-node-cache-data.md`); `cleanup-function`, `doc-indexer`, and `s3-vectors-provisioner` turn `no-console` off because they have no cache-data dependency, and new `console` calls there must not log secrets.
7. "Unused variables": prefix with `_` to keep a documented parameter, and rename the JSDoc `@param` to match; use `catch {` for an unused error.
8. "Generated files": `config/release-version.js` is written by `application-infrastructure/build-scripts/write_release_version.py` before the build loops and is linted, so the generator must emit lint-clean output.
9. "Blame": `git config blame.ignoreRevsFile .git-blame-ignore-revs`, with a `bash` example, and what the file lists.

**`docs/developer/README.md`.** Add under "Guides", after the "Testing guide" line:

```markdown
- [Code style and lint](code-style.md) - 2-space indentation, running lint in a package, the Build-stage lint gate, and skipping the reindent commit in `git blame`
```

**`ARCHITECTURE.md`.** Line 940 becomes:

```markdown
2. **Pre-build** — Lint and test all Lambda functions and layers, create SSM parameters (hash salt, domain lists) if they don't exist
```

**No change, checked and recorded:** `DEPLOYMENT.md` does not list the Build-stage steps. `docs/admin-ops` mentions `npm run lint` only in the generic sidecar examples (`docs/admin-ops/deployment/sidecar-metadata-codebuild.md`, `sidecar-metadata-github-actions.md`), which describe other repositories' builds. `docs/end-user` covers the API only.

Commit 4, staged by path:

```bash
L=application-infrastructure/src/lambda
git add -- .editorconfig .git-blame-ignore-revs .gitignore application-infrastructure/buildspec.yml \
  docs/developer/code-style.md docs/developer/README.md ARCHITECTURE.md \
  $L/auth-function/package.json $L/read-function/package.json $L/doc-indexer/package.json \
  $L/cleanup-function/package.json $L/s3-vectors-provisioner/package.json \
  $L/layers/doc-ai-common/package.json $L/layers/tier-common/package.json $L/layers/search-common/package.json
git diff --cached --name-only
git commit -m "0-0-8-lint-indent-and-code-style: commit 4, lint gate in buildspec, --max-warnings 0, .editorconfig, .git-blame-ignore-revs, code style docs"
```

### 8. Commit 5: changelog and record (Requirement 15)

Repeat the version lookup: the newest version heading in `CHANGELOG.md` must be `## v0.0.8 (unreleased)` and it must be the only `(unreleased)` heading. If not, leave `CHANGELOG.md` unchanged and note it for the owner in `VERIFICATION.md`.

The heading block is an uncommitted owner edit today (`## v0.0.8 (unreleased)` followed by `- TODO`). Leave the `- TODO` line in place, since it is the owner's placeholder, and add the category below it:

```markdown
### Changed

- **Lambda packages: 2-space indentation and a lint gate in the Build stage** - All 8 packages under `application-infrastructure/src/lambda/` now use 2-space indentation and pass `npm run lint` with no errors or warnings. The functions behave as before. The Build stage now runs `npm run lint` (`eslint . --max-warnings 0`) in every function and layer before its tests, and any lint error or warning fails the build. Run `npm run lint` in each package you change before pushing, and run `git config blame.ignoreRevsFile .git-blame-ignore-revs` so `git blame` skips the reindent commit. See [Code style and lint](docs/developer/code-style.md). [Spec: 0-0-8-lint-indent-and-code-style](.kiro/specs/0-0-8-lint-indent-and-code-style/)
  - `auth-function`: the two Cognito trigger log lines (`Post-Confirmation trigger error`, `Unhandled Cognito trigger source`) are now written through `DebugAndLog`, so their format changes. No metric filter matches them.
  - `doc-indexer`: no longer logs the SSM parameter path of the GitHub token on each token fetch.
  - New root `.editorconfig` for JavaScript files.
```

The link targets are relative to the repository root, as the changelog convention requires. (The v0.0.7 entries use `../.kiro/specs/...`; this entry follows the convention, not those entries.) No issue link, because the spec has no issue number.

Check with `git diff CHANGELOG.md` that the only differences from `HEAD` are the owner's heading block and the new lines. Then:

```bash
git add -- CHANGELOG.md .kiro/specs/0-0-8-lint-indent-and-code-style/
git diff --cached --name-only
git commit -m "0-0-8-lint-indent-and-code-style: commit 5, CHANGELOG entry and verification record"
git push origin dev
```

`git add` of the spec directory adds `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, and `VERIFICATION.md`. `ISSUE.md` is already tracked. Commit 5 is not merged into `test`.

## Data Models

No stored data, API contract, cache key, or template parameter changes. The only new records are files in the repository:

| File | Content | Written by |
|------|---------|------------|
| `.git-blame-ignore-revs` | One comment line and the full SHA of Commit 1 | Task 7.4 |
| `.editorconfig` | The fixed content in Components 7 | Task 7.4 |
| `VERIFICATION.md` (this spec) | Baseline, per-commit local checks, test-stage results, manual checks, follow-ups | Tasks 1.3 to 10.7 |

## Correctness Properties

These invariants must hold after the commits named. Each is checked by a command, not by reading.

| # | Property | Holds after | Check |
|---|----------|-------------|-------|
| CP1 | Commit 1 changes whitespace only and keeps every file's line count | Commit 1 | L2 |
| CP2 | Every package's passed, failed, skipped, and total test counts equal the Baseline | Commits 1, 2, 3 | L1 |
| CP3 | Each Identical-copy group has one md5 sum (configs: three groups after Commit 3) | Commits 1, 2, 3 | L3 |
| CP4 | No assertion, test, hook, mock setup, or property line is added, removed, or altered | Commit 3 | L5 |
| CP5 | `npm run lint` exits 0 with no warning in all 8 packages | Commits 3, 4 | L4 |
| CP6 | A lint error or warning makes the build loop exit non-zero at that package | Commit 4 | L6, V2 |
| CP7 | `.git-blame-ignore-revs` lists exactly one SHA, Commit 1's, and blame skips it | Commit 4 | Components 7 blame check |
| CP8 | No path outside Requirement 1.1 is changed | Every commit | L7 |
| CP9 | `TEST_MCP_API_KEY` appears in no file, commit, log, or console output | Whole run | Task 10.7 grep, secret-handling rules |

## Testing Strategy

This feature adds no tests; the existing suites are the guard (D2). The strategy is the Baseline comparison, the local checks below before each commit, and the read-only test-stage checks after the push.

### Local checks (before each commit)

| Check | Commits | Command (Components) | Pass |
|-------|---------|----------------------|------|
| L1 test counts | 1, 2, 3 | Component 1 test loop | Equal to the Baseline for every package |
| L2 whitespace-only | 1 | Component 2 checks | 0 content lines; no line-count change |
| L3 md5 groups | 1, 2, 3 | Component 1 md5 commands | One distinct sum per group (configs: three groups after Commit 3) |
| L4 lint clean | 3, 4 | `npm run lint` per package | Exit 0 in all 8 |
| L5 assertion guard | 3 | Component 6 grep | Every printed line is a binding removal |
| L6 gate proof | 4 | Component 7 stdin probes | Both exit 1 |
| L7 scope | 1 to 5 | `git diff --cached --name-only` | Only the paths in Requirement 1.1 |

### Test-stage checks (Requirements 13, 14)

**Secret handling.** Load `.env` inside each shell with `set -a; . ./.env; set +a`. Never run `cat .env`, `env`, `printenv`, `set -x`, `bash -x`, or `curl -v`, and never echo `TEST_MCP_API_KEY`. Send the key through curl's header-from-stdin option, so it is not in the command line, a file, or the output:

```bash
set -a; . ./.env; set +a
mcp_call() {  # $1 = JSON-RPC request body. Prints only a summary.
  printf 'X-API-Key: %s\n' "$TEST_MCP_API_KEY" |
    curl -sS --max-time 30 -H @- -H 'Content-Type: application/json' \
      -H 'Accept: application/json, text/event-stream' -X POST --data "$1" "$MCP_ENDPOINT" |
    jq -c '{id, hasResult: has("result"), error: .error, isError: (.result.isError // false)}'
}
```

`printf` is a shell builtin, so the key never appears in a process argument list. The Read function accepts `X-API-Key` (`read-function/utils/auth-resolver.js`). `.env` values other than `TEST_MCP_API_KEY` (stack names, domain, pipeline ARN) are not secrets and may be recorded in `VERIFICATION.md`, as the 0-0-7 records do.

Common setup for AWS checks:

```bash
set -a; . ./.env; set +a
AWS=(aws --profile "$PROFILE" --region "$REGION")
PIPELINE_NAME="${PIPELINE_ARN##*:}"
FN_PREFIX="${PREFIX}-${PROJECT_ID}-${STAGE_ID}"
```

**Pre-push snapshot (P0).** Before pushing, record for comparison: `describe-stacks` `StackStatus` and `LastUpdatedTime`; for `${FN_PREFIX}-ReadFunction`, `-AuthFunction`, `-CleanupFunction`, and `-DocIndexer`, `get-function-configuration --query '[LastModified,CodeSha256,Layers[].Arn]'`; and the count of error lines (pattern in V6) in each function's log group over the previous 24 hours. Note the push time in UTC.

**Push (Requirement 13.1).**

```bash
git fetch origin
git merge-base --is-ancestor origin/test dev && echo "fast-forward possible"
git push origin dev
git push origin dev:test
git fetch origin && git branch -f test origin/test
git rev-parse origin/test
```

`git push origin dev:test` refuses anything but a fast-forward, which is the merge Requirement 11.5 allows. If `origin/test` is not an ancestor of `dev`, run `git checkout test && git merge --no-ff dev && git push origin test && git checkout dev` instead. Do not use `--force` in any form.

**V1 pipeline.** Find the execution for the pushed SHA and poll until it ends (poll every 60 s; give up after 60 minutes and record a timeout):

```bash
SHA=$(git rev-parse origin/test)
"${AWS[@]}" codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 10 \
  --query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='$SHA'].[pipelineExecutionId,status,startTime]" --output text
"${AWS[@]}" codepipeline get-pipeline-state --name "$PIPELINE_NAME" \
  --query 'stageStates[].[stageName,latestExecution.pipelineExecutionId,latestExecution.status]' --output text
```

Pass: status `Succeeded`, and Source, Build, Deploy, and PostDeploy all succeeded for that execution id. PostDeploy runs the deployment verifier, so its success covers the existing post-deploy checks.

**V2 build log.** The Build action is `PackageExport`:

```bash
BUILD_ID=$("${AWS[@]}" codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" \
  --filter pipelineExecutionId="$EXEC_ID" \
  --query "actionExecutionDetails[?stageName=='Build'].output.executionResult.externalExecutionId | [0]" --output text)
read -r GROUP STREAM < <("${AWS[@]}" codebuild batch-get-builds --ids "$BUILD_ID" \
  --query 'builds[0].logs.[groupName,streamName]' --output text)
"${AWS[@]}" logs filter-log-events --log-group-name "$GROUP" --log-stream-names "$STREAM" \
  --filter-pattern '?"Processing function" ?"Processing layer" ?"max-warnings" ?"> jest" ?"problem"' \
  --query 'events[].message' --output text
```

Pass: 8 lines `> eslint . --max-warnings 0`, each after its package's `Processing ...` line and before its `> jest` line, and no ESLint problem summary (`✖ N problem`).

**V3 stack and functions.** `describe-stacks` shows `UPDATE_COMPLETE` with `LastUpdatedTime` after the push. `get-function-configuration` for the four functions shows `LastModified` after the push, `State` `Active`, `LastUpdateStatus` `Successful`, and a `CodeSha256` different from P0. The `${FN_PREFIX}-DocAiCommon` layer version attached to the Read function and the DocIndexer is higher than in P0. `S3VectorsProvisioner` is a custom resource and is not invoked again unless its properties change; record its `LastModified` only.

**V4 MCP requests.**

```bash
curl -sS --max-time 30 -H 'Content-Type: application/json' -X POST \
  --data '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' "$MCP_ENDPOINT" | jq -c '{hasResult: has("result"), error}'
mcp_call '{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"lint-spec-verify","version":"0.0.0"}}}'
mcp_call '{"jsonrpc":"2.0","id":3,"method":"tools/list"}'
mcp_call '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_categories","arguments":{}}}'
mcp_call '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"search_documentation","arguments":{"query":"cache-data"}}}'
```

Pass: each returns `hasResult: true`, `error: null`, and `isError: false`. These exercise the reformatted router, rate limiter, `xray-capture.js`, and `documentation.js`. A rate-limit `429` is not a failure of this change; wait for the window and retry once.

**V5 Auth function.**

```bash
curl -sS --max-time 30 -H 'Authorization: Bearer invalid-token-for-verification' \
  -w '\nHTTP %{http_code}\n' "${MCP_ENDPOINT%/mcp/v1}/mcp/auth/profile"
```

Pass: a 4xx JSON response; `401` with `{"error":"Unauthorized"}` is expected (`auth-function/controllers/profile.js`). A 5xx fails the check.

**V6 logs.** For each of the four functions, take the log group from `get-function-configuration --query LoggingConfig.LogGroup` (the template sets no custom `LoggingConfig`, so expect `/aws/lambda/<function-name>`, and use that name if the query returns `None`) and run:

```bash
"${AWS[@]}" logs filter-log-events --log-group-name "$LG" --start-time "$PUSH_MS" \
  --filter-pattern '?ImportModuleError ?SyntaxError ?"Unhandled error" ?"Runtime.UserCodeSyntaxError"' \
  --query 'length(events)' --output text
```

Pass: no match in the Read or Auth function, or no more than P0's rate. For DocIndexer and Cleanup, also check for `START RequestId` since the push. If either ran, apply the same error check. If neither ran, record a manual owner check.

**Manual owner checks** (written to `VERIFICATION.md`, not blocking, Requirement 13.6):

1. On `test`, start a password reset in the browser and confirm the Auth function log shows the `Unhandled Cognito trigger source` warning through `DebugAndLog` (needs a browser and a write action).
2. If no scheduled or stream-triggered run happened: invoke or wait for a DocIndexer run, and a Cleanup function run on a TTL deletion, and check their logs (write actions).
3. Promote to `beta` and `prod` through the normal merge flow and confirm each build's lint lines (other stages).

### `VERIFICATION.md` skeleton

```markdown
# Verification record: 0-0-8-lint-indent-and-code-style

## Baseline
(commit, date, per-package test counts, lint counts, md5 groups)

## Local checks per commit
| Commit | SHA | L1 tests | L2 whitespace | L3 md5 | L4 lint | L5 asserts | L6 gate | L7 scope |

## Test stage
(push time UTC, pipeline execution id, P0 snapshot, V1 to V6 results with commands; secrets shown as $TEST_MCP_API_KEY)

## Documentation check
(DEPLOYMENT.md, docs/admin-ops, docs/end-user: no change needed, with reason)

## Manual checks for the owner
(numbered, each with why it could not run unattended)

## Follow-ups for the owner
(prune-tests keeps the `npm run lint || exit 1` line before the tests in both loops, and checks whether the mid-block `NODE_ENV=test npm test` fails the build on its own; rate-limit spec re-derives citations; 2-space style in other 0-0-8 specs; the `- TODO` line under v0.0.8 in CHANGELOG.md; TODO.md status for this spec)
```

## Error Handling

| Situation | Handling |
|-----------|----------|
| A test count differs from the Baseline after a step | Do not commit. Find the edit that caused it with `git diff` and the failing test's output, then edit it back by hand, or restore that one file with `git checkout -- <file>` (only files under `application-infrastructure/src/lambda/` that this step changed) and redo its edits. Rerun the counts |
| Commit 1 check L2 finds a non-whitespace change | Do not commit. `git checkout -- <file>` for that file and rerun the indent command on it; if it repeats, record the file and convert it by hand with whitespace-only edits |
| A Deployed-code finding cannot be fixed under the rules in Component 5 | Leave it, record it in `VERIFICATION.md`, and stop before Commit 3. Lint cannot be gated with an open finding |
| The pipeline fails in Build on lint | Read the log (V2), fix on `dev` with a new commit, push `dev`, fast-forward `test` again. Never rewrite pushed commits |
| The pipeline fails in Build on tests, Deploy, or PostDeploy | Stop. Record the failure and logs in `VERIFICATION.md`. Fix forward only if the cause is clearly in this change; otherwise leave it for the owner |
| An MCP or Auth check fails | Compare with P0 and the logs. If the change caused it, fix forward on `dev` and redeploy `test`. Never touch `beta` or `main` |
| Rollback of the whole change is needed | The owner reverts the merge on `test` through the normal flow. This spec does not revert pushed history |

## Security considerations

- **No new trust boundary.** Only formatting, configs, two log calls, dead-code removal, a buildspec line per loop, and docs change. No IAM, template, input path, or dependency change.
- **Reviewable diffs.** Commit 1 is proven whitespace-only; only it is listed in `.git-blame-ignore-revs`, so token changes stay visible in blame.
- **Security-sensitive files** (`ingress-guard.js`, `jwt-validator.js`, `password-validator.js`, `rate-limiter.js`) get whitespace, auto-fix, catch-binding, or parameter-rename edits only, and their tests must keep their counts. V4 and V5 exercise the rate limiter and JWT validation on the stage.
- **Log hygiene improves.** The token-path debug line in `doc-indexer` is removed. Turning `no-console` off in `cleanup-function` and `doc-indexer` is documented with `// >!`, and the code-style page tells reviewers to check new `console` calls there.
- **`checkBucketAccess` keeps returning `true`.** Removing the dead `command` object does not hide that the documented tag check is missing; that gap is tracked by `0-0-8-check-bucket-access-tag`.
- **Secrets.** `TEST_MCP_API_KEY` is sent through curl's stdin header option and never printed, written, or committed. All AWS calls are `list-*`, `get-*`, `describe-*`, `batch-get-*`, or Logs reads.

## Deviations from PLAN.md

1. **Landing without a PR.** PLAN.md Section 6 ("Sequencing") says this spec lands "as one PR merged without squashing". The owner's Requirement 13 has the implementing agent commit to `dev`, push it, and merge `dev` into `test` itself, and the remotes are CodeCommit (`origin`) and GitHub (`github`, off limits). So no PR is opened. The intent is kept: the commits stay separate and unsquashed, and `test` only fast-forwards (or takes a merge commit), so the Commit 1 SHA in `.git-blame-ignore-revs` stays valid.
2. **The CHANGELOG entry moves from Commit 4 to a fifth commit.** PLAN.md puts the CHANGELOG entry in Commit 4. The task brief and the changelog convention make it the final task, after the test-stage verification. It goes into Commit 5 with `VERIFICATION.md` and the spec documents, which is pushed to `dev` and not merged into `test`, because it changes no deployed file. The documentation stays in Commit 4 as planned.
3. **`rate-limiter.js` `isPublic` becomes `_isPublic`.** PLAN.md says to rename it "unless removing it keeps the line count". Deleting a one-line declaration always changes the line count, so the rename is the only option that meets the plan's line-stability rule.
4. **Test runs use `NODE_ENV=test npm test` from a shell, under `timeout`.** PLAN.md Step 0 says "run `npm test`". The workspace rule forbids calling `npm test` from inside a test file, not from a shell, so the plan is followed as written, matching the buildspec command. This is a clarification, not a change.
5. **The gate line is `npm run lint || exit 1`, not `npm run lint`.** PLAN.md (D9, Section 6) adds `npm run lint` as one line per loop and calls the gate fail-fast. Both loops are single multi-line command entries, and I could not confirm from the CodeBuild documentation that a failing command in the middle of such an entry fails the build. A plain `npm run lint` could then fail silently when a later command in the loop succeeds. `|| exit 1` keeps it one line in the same position and makes the failure explicit. It changes nothing when the shell already stops on errors.

## Requirement traceability

| Requirement | Design section |
|-------------|----------------|
| 1 Scope | Conventions, Components 2 to 8 (staging by path), L7 |
| 2 Baseline | Components 1 |
| 3 Indent-only | Components 2, L2 |
| 4 Other auto-fixes | Components 3 |
| 5 ESLint configuration | Components 4 |
| 6 Hand fixes, deployed code | Components 5 |
| 7 Hand fixes, tests | Components 6, L5 |
| 8 Lint scripts | Components 7, L4 |
| 9 Build gate | Architecture, Components 7, L6, V2 |
| 10 Editor and blame | Components 7 |
| 11 Commit sequence | Architecture (commit flow), Components 2 to 8, Push |
| 12 Documentation | Components 7 |
| 13 Autonomous verification | Test-stage checks (secret handling, push, V1 to V6, manual checks) |
| 14 Test-stage checks | Test-stage checks, `VERIFICATION.md` skeleton |
| 15 Changelog | Components 8 |
| 16 Out of scope | What is not designed here, Security considerations |

## Implementation order

1. Baseline and `VERIFICATION.md` skeleton.
2. Commit 1 (indent-only) after L1, L2, L3.
3. Commit 2 (auto-fixes) after review, L1, L3.
4. Commit 3 (configs, Deployed-code fixes, Test-file fixes) after L1, L3, L4, L5.
5. Commit 4 (scripts, gate, dotfiles, docs) after L4, L6, L7 and the blame check.
6. P0 snapshot, push `dev`, fast-forward `test`.
7. V1 to V6 on the test stage, manual checks written down.
8. Commit 5 (CHANGELOG, `VERIFICATION.md`, spec documents), push `dev`.

## Open points carried into implementation

None block the work. Left to implementation judgment, within the rules above:

- The exact wording of `docs/developer/code-style.md`, within the outline in Components 7.
- The handling of any lint finding in Deployed code that PLAN.md did not list, within the rules in Components 5.
