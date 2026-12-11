# Post-deploy test suite does not run

> **Status**: Locked on 2026-12-10. Ready for requirements.md
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `6714bc0` on 2026-12-10 (the issue was checked at `7acaf7d` on 2026-10-21)

## 1. Summary

`application-infrastructure/tests/postdeploy/` holds 25 Jest suites (119 tests) for the post-deploy scripts, their Node helpers, the landing page, and the post-deploy buildspec. Nothing runs them, and the package cannot run as committed because its `test` script and Jest config load Jest from `src/node_modules`, which the v0.0.6 move deleted. Run by hand, 3 tests fail on stale expectations, and 9 suites test a copy of the logic instead of the scripts. The post-deploy scripts publish the static site and docs with `aws s3 sync --delete`, so they deserve a real gate.

The fix: make the package self-contained like its sibling `tests/postdeploy-verify` (exact pins, lockfile, ESM `*.jest.mjs`), run it in the PostDeploy `pre_build` phase after the verifier's tests, fix the three stale tests to the current intended behavior, and rewrite the copy-based suites to run the real scripts in a temporary root with stub `aws` and `pandoc` commands and a scrubbed environment. Agents implement and verify it end to end on the `test` stage, including one deliberate red pipeline run that proves the new step fails the build. It lands after the prune spec's Build-loop gate and before the rest of the prune spec (D5).

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | 25 suites, 119 tests | **Confirmed** | Re-ran the Reproduce command at `6714bc0`: `Test Suites: 2 failed, 23 passed, 25 total`, `Tests: 3 failed, 116 passed, 119 total`, 4.1 s |
| 2 | No buildspec runs the suite | **Confirmed** | `buildspec-postdeploy.yml:43-68` runs only `src/static` and `tests/postdeploy-verify`. `buildspec.yml` has no reference. The only `tests/postdeploy` match in either buildspec is the verifier path at `buildspec-postdeploy.yml:65` |
| 3 | `package.json` and `jest.config.js` load Jest from `src/node_modules` | **Confirmed** | `tests/postdeploy/package.json:7`, `tests/postdeploy/jest.config.js:7`. The package declares no dependencies |
| 4 | Shared `src/package.json` deleted in `c5b2966` (2026-07-22) | **Confirmed** | `git show --stat c5b2966` removes `application-infrastructure/src/package.json` |
| 5 | `buildspec-structure.test.js` needs `js-yaml` | **Confirmed** | `unit/buildspec-structure.test.js:6` |
| 6 | Three tests fail, for the stated reasons | **Confirmed** | `unit/landing-page.test.js:38` rejects any `<script` tag; `public/index.html:115,118` has two inline scripts (added `bb36e82`, 2026-03-23). `landing-page.test.js:57` expects `<style>`; the page links `../css/index.css` at `public/index.html:7` (since `d2a1df4`, 2026-04-01). `unit/settings-loader.test.js:8` expects beta to equal defaults; `src/static/settings.json` gives `beta` a `domain` (added `d2a1df4`, kept by `899e81e` and `4e3c399`) |
| 7 | The three went stale while `src/node_modules` still existed | **Confirmed** | Stale since March and April 2026; `src/package.json` removed July 2026 |
| 8 | Suites not run on fast-check 4.x | **Changed** | Ran them with the verifier's pinned set (Jest 30.5.2, fast-check 4.10.2, js-yaml 4.3.2 from `tests/postdeploy-verify/node_modules`): same 3 failures, 116 passed. fast-check 4 is safe |
| 9 | 16 suites test real files, 9 test a copy | **Confirmed** | The 9 define the logic inline: `property/stack-name-derivation` (`deriveStackName`), `output-isolation`, `path-mapping`, `directory-filtering`, `consolidation` (`simulateConsolidation`), `unit/link-rewriting` (JS replace chain and a copied `sed` expression at `:105`), `unit/duplicate-h1-removal` (`stripFirstH1` and copied `sed` at `:98,117`), `property/script-tag-case-bug` and `script-tag-case-preservation` (regexes from `landing-page.test.js` itself) |
| 10 | PostDeploy project sets `NODE_ENV=production` | **Confirmed by upstream reading, not in this repo** | Smoke plan `0-0-7-postdeploy-smoke-verification/PLAN.md:64` (upstream `postdeploy-project.yml`). The verifier's `npm ci --include=dev` works on `test`, which is consistent. Runtime check: `codebuild batch-get-builds` lists `environment.environmentVariables` names (read names only) |
| 11 | Four suites spawn processes with `execFileSync` and timeouts | **Confirmed** | `apply-settings`, `resolve-and-render-spec` (`timeout: 15000`), `link-rewriting` (`:111`, 5000), `duplicate-h1-removal` (`:102,121`, 5000). All use `execFileSync`, no shell |
| 12 | Smoke spec Requirement 16.7 changes `buildspec-structure.test.js` to five scripts | **Landed** | `f6db48c` (2026-10-27); `unit/buildspec-structure.test.js:104,111` expect five scripts ending with `05-verify-deployment.sh`. It passes today |
| 13 | `error-handling.test.js` checks only 01 to 04, so `05-verify-deployment.sh` gets no convention checks unless this work adds it | **Partially confirmed** | The list is 01 to 04 (`unit/error-handling.test.js:12-17`). But `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs:148-225` already checks `05` for strict mode, the log prefix, no tracing, the SSM names, and `bash -n`. Adding `05` to the existing list as-is would fail: `05` has no `ERROR:` lines by design (`05-verify-deployment.sh:19`, "The Verifier owns the WARN and ERROR lines") and the test requires at least one |
| 14 | `tests/postdeploy-verify` landed with exact pins, lockfile, and `npm ci --include=dev` in `pre_build` | **Confirmed** | `tests/postdeploy-verify/package.json`, `package-lock.json`, `buildspec-postdeploy.yml:62-68` |
| 15 | `tests/kiro-skills` and `tests/unit/models` also run nowhere | **Out of scope here** | Owned by `0-0-8-prune-tests-and-ensure-automation` (Decision D1) |
| 16 | Lint spec might have changed the buildspecs | **Checked** | `0-0-8-lint-indent-and-code-style` (`29fff90`) added `npm run lint \|\| exit 1` to both `buildspec.yml` loops only. It did not touch `buildspec-postdeploy.yml` and did not lint `tests/postdeploy` |

**Needs runtime verification** (each is resolved by the pipeline phase in Section 6.6, D13):

- R1. A failing command that is its own `pre_build` list item fails the PostDeploy build and skips the `build` phase (scripts 01 to 05). The CodeBuild buildspec reference says "If any command in a phase fails, the phase fails" and the remaining commands are skipped (https://docs.aws.amazon.com/codebuild/latest/userguide/build-spec-ref.html, `phases/*/finally`). This repository has not observed it for the PostDeploy project. Resolved by push 1. It matters because the lint spec observed the opposite inside a multi-line block: a mid-block `NODE_ENV=test npm test` in the `buildspec.yml` loop does not fail the build (`0-0-8-lint-indent-and-code-style/VERIFICATION.md:156,176`).
- R2. The real scripts run under Jest with stubs in the CodeBuild image (GNU `sed -i '0,/re/'` and `grep -P` in `03-generate-markdown-docs.sh:93,138`, bash 5). Resolved by push 2, the first run that contains the rewritten suites.

## 3. Current state

- **Package.** `tests/postdeploy/` is CommonJS: 16 `property/*.property.test.js`, 9 `unit/*.test.js`, `fixtures/openapi-sample.json`, `jest.config.js`, and a `package.json` with no dependencies. It was added with the post-deploy stage (`ad63517`, 2026-03-16) and last edited by `f6db48c` (five-script order) and `71251f0` (fixture rename). Specs ran it by hand with the shared `src/` Jest, which no longer exists.
- **Sibling package.** `tests/postdeploy-verify/` (from the smoke spec) is the model to follow: `"type": "module"`, `test` = `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, exact pins (`@jest/globals` and `jest` 30.5.2, `fast-check` 4.10.2, `js-yaml` 4.3.2, `ajv`, `ajv-formats`), a `minimatch` override (`^11.0.12`, see `docs/developer/release-process.md:144`), `testMatch: ['**/*.jest.mjs']`, committed lockfile. It also tests `resolve-and-render-spec.js` (`docs-page-tests.jest.mjs`), which partly overlaps `tests/postdeploy/unit/resolve-and-render-spec.test.js` (both check the usage line and exit 1).
- **Stub pattern already in use.** `tests/postdeploy-verify/wrapper-origin-protection-tests.jest.mjs:41-123` writes a stub `aws` into a temp directory and runs bash with an explicit env (`PATH: ${stubDirectory}:/usr/bin:/bin` plus named variables), not a copy of `process.env`. The revived suites reuse this pattern.
- **Buildspec guard that constrains placement.** The verifier's buildspec tests find "the verifier install" as the first `npm ci --include=dev` in `pre_build` and require `NODE_ENV=test npm test` right after it, and require the last `pre_build` command to be `cd "$CODEBUILD_SRC_DIR"` (`buildspec-and-wrapper-tests.jest.mjs:81-109`). A new step with the same two commands must come after the verifier's step and end with `cd "$CODEBUILD_SRC_DIR"`, or those tests break.
- **Scripts under test.** `01` calls `aws cloudformation` and `aws apigateway get-export` and writes `build/staging/api-spec/env.sh`. `02` runs `node resolve-and-render-spec.js`. `03` copies `docs/end-user/<dir>` to a temp dir, strips the first H1, runs `pandoc`, renames `README.html`, rewrites `.md` links with `sed`, injects breadcrumb and footer. `04` consolidates into `build/final`, calls `aws cloudformation describe-stack-resource` for Cognito IDs, runs `apply-settings.js`, then `aws s3 sync build/final s3://${S3_STATIC_HOST_BUCKET}/${STAGE_ID}/public/ --delete` (`04-consolidate-and-deploy.sh:148`). All paths are relative to the repository root.
- **PostDeploy project** (smoke plan `PLAN.md:63-65`, from the upstream templates): image `amazonlinux-x86_64-standard:5.0`, `BUILD_GENERAL1_SMALL`, no build timeout set, env includes `S3_STATIC_HOST_BUCKET`, `PARAM_STORE_HIERARCHY`, `NODE_ENV=production`. The role can `ssm:PutParameter` on the hierarchy, read the application stack, and write the static bucket. Logs go to `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`. Pandoc is installed in the `install` phase, so it exists during `pre_build`. The buildspec has no `cache:` section, so `npm ci` downloads each run.
- **Pipeline timing on `test`** (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md:109-117`): about 9 minutes end to end; PostDeploy about 1 minute. The pipeline runs in `SUPERSEDED` mode (same file, V-B 1).
- **Release tooling** lists test packages by hand: `.kiro/skills/prepare-release/SKILL.md:35-36` and `docs/developer/release-process.md:43`. `ARCHITECTURE.md:931` and `docs/admin-ops/post-deploy-verification.md:134` describe the PostDeploy `pre_build` tests.

## 4. Review

### 4.1 Security

- **The tests run with pipeline credentials.** In CodeBuild, `pre_build` has the PostDeploy role's container credentials (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`) and `S3_STATIC_HOST_BUCKET` in the environment. A rewritten suite that runs the real `04` and accidentally reaches the real `aws` would run `s3 sync --delete` against the stage's static bucket. Required controls, all in the shared run helper, each with a `// >!` comment:
  - Build the child env from an allowlist of named variables. Never spread `process.env`. No `AWS_*` variable except a fake `AWS_REGION`; `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` point at `/dev/null`.
  - `PATH` is `${stubDir}:/usr/bin:/bin`, with `node` provided as a symlink inside `stubDir` to `process.execPath`, so the directory that holds the real `aws` (often `/usr/local/bin`) is never on the path.
  - `S3_STATIC_HOST_BUCKET` and stack names are obviously fake values.
  - The stub `aws` logs every call to a file, and each test asserts the stub was called. That proves the real CLI was not.
  - A dedicated test asserts that running `04` through the helper with the parent's environment variables set still records the `s3 sync` call in the stub log.
- **No network, no secrets.** The suites make no network or AWS calls and read no `.env`. They never reference `TEST_MCP_API_KEY`.
- **Process execution.** Keep `execFileSync`/`execFile` with argument arrays and per-call timeouts (steering: secure coding, Rule 5). No shell strings.
- **Supply chain.** Dev dependencies install and run inside a role that can write S3 and SSM. Exact pins, a committed lockfile, and `npm ci` limit drift. The verifier lockfile has two install-script packages (`@parcel/watcher`, `unrs-resolver`); the new lockfile will likely have the same. `npm audit` for dev-only packages is owned by the prune spec (Decision D1); `--ignore-scripts` is spun off to the prune spec (D16, S2).
- **Autonomous verification.** Agents load `.env` with `set -a; . ./.env; set +a`, never `set -x`, and never echo a value. Only variable names appear in records. MCP requests use no key (D14). Copied CloudWatch lines are filtered to test summaries and script INFO lines.
- **Disclosure.** Nothing here is an exploitable weakness in the deployed service. No special handling of ISSUE or PLAN text is needed.

### 4.2 Software engineering

- **Stale tests.** All three changes were deliberate owner commits (`bb36e82`, `d2a1df4`), so the tests are wrong, not the page. The intent of "no external JS" is now enforced better by `src/static/tests/external-scripts-pinned.jest.mjs`. The replacement assertions are in Section 6.2 (D10).
- **Copy-based suites.** Each one passes whatever the scripts do. Running the real script against fixtures with stub commands tests the real `sed`, loops, and copies without editing the scripts. `script-tag-case-bug` and `script-tag-case-preservation` test regexes that live in another test; they guard nothing in the product, so they are deleted (D9).
- **ESM conversion.** Every rewritten suite is a new test, so it must be `*.jest.mjs` (workspace rule). The helpers are CommonJS (`module.exports`), which ESM can import, and `settings.json` can be read with `fs`. Converting the other 16 is mechanical and lets one Jest config match one pattern (D8).
- **Convention checks.** Extending `error-handling` to discover every `postdeploy-scripts/*.sh` by glob, instead of a hard-coded list, catches a future `06-*.sh`. Rules must fit each script: `05` legitimately has no `ERROR:` lines (D11).
- **A gate cannot guard its own existence.** If someone removes the new `pre_build` step, tests in `tests/postdeploy` stop running and cannot notice. The guard belongs in a package that keeps running: the verifier package's buildspec tests (D12).
- **Property-test iterations.** Non-spawning property suites keep `numRuns: 100`. Property suites that spawn bash use at most 10 runs (test-execution-monitoring Rule 6, which is more specific than the general 100-iteration guidance). Each spawn has a timeout of at most 30 s and each test at most 120 s.
- **Platform.** `03` needs GNU `sed` and `grep -P`. Tests run on Linux (CodeBuild and this workstation). A macOS developer would see failures; the developer doc should say so rather than skipping tests.
- **Naming.** New files follow the steering names: `*-tests.jest.mjs` and `*-property-tests.jest.mjs`.
- **Docs to update:** `ARCHITECTURE.md:931`, `docs/admin-ops/post-deploy-verification.md:134`, `docs/developer/release-process.md:43` and `:144` (the override now covers 12 packages), `.kiro/skills/prepare-release/SKILL.md:35-36`, `CHANGELOG.md` v0.0.8. `docs/developer/testing.md` belongs to the prune spec.

### 4.3 Cloud engineering

- **Where it runs.** Every file under test takes effect only in the PostDeploy stage: scripts 01 to 05, the helpers, `src/static/public`, and `settings.json` are published by `04`. Running the suite in PostDeploy `pre_build` gates exactly the step it protects, next to the two sibling packages, with Pandoc available. The cost is that a failing test also skips `05`, so that deployment is unverified, and the pipeline fails, which blocks promotion. That is the same trade-off the smoke spec accepted for the verifier's tests (smoke plan `PLAN.md:170`). Running it in the Build stage would stop a docs-tooling bug before the stack deploys, but it also blocks Lambda deploys for a docs-only problem, and it must not go inside the `buildspec.yml` loops, where a failing `npm test` does not fail the build. The suite runs in PostDeploy `pre_build` (D7).
- **Cost and time.** The suite takes about 4 s locally today; real-script suites add a few seconds. `npm ci` adds roughly 10 to 20 s per PostDeploy run. No new AWS resources, IAM, template, or parameter changes.
- **Stages.** Same buildspec for test, beta, and prod. No stage-specific behavior.
- **Rollback.** Reverting the buildspec step and package commit restores today's state. No stored data changes.
- **Pipeline sharing.** The prune spec's agent may push to `test` in the same period. With `SUPERSEDED` mode, a push during another run replaces it. The verification loop must wait for an idle pipeline and identify its own execution by source revision. The landing order with the prune spec is D5.

## 5. Gaps and observations

- The issue predates the smoke spec landing. Its "after it lands" items are now facts: `05` exists, the five-script order test exists, and `05` already has convention checks in the verifier package (claims 12 and 13).
- The issue does not say how to test shell scripts that call AWS without calling AWS. Section 6.3 answers this.
- The prune spec's ISSUE links to `../0-0-7-revive-postdeploy-tests/ISSUE.md`, but this spec is `0-0-8-revive-postdeploy-tests`. The prune plan should fix the link. This plan does not edit that directory.
- The lint handover to the prune spec lists `src/static`, `postdeploy-scripts`, and `tests/postdeploy-verify`, but not `tests/postdeploy`. Recorded in Section 6.8.
- `TODO.md` has uncommitted owner edits. Agents must not stage or edit it. The final report suggests the TODO line change instead.
- Overlap: both packages test the generator's usage line. Note only.
- The previous autonomous run found that the agent sandbox refused `git push`, and the command guard blocked a keyed MCP request (`0-0-8-pin-auth-page-cdn-script/VERIFICATION.md:59,100`). The loop in Section 6.6 has a human fallback for push.
- With D8 (convert everything to ESM) and D13 (natural red run) together, push 1 cannot use the final ESM config: `testMatch: ['**/*.jest.mjs']` would find no suites, and `"type": "module"` would break the CommonJS `.test.js` files. Push 1 therefore uses an interim CommonJS config (Section 6.6, D13).

## 6. Proposed approach

### 6.1 Package (D6, D8)

`application-infrastructure/tests/postdeploy/` stays its own package and becomes self-contained ESM, matching `tests/postdeploy-verify`:

- `package.json`: `"private": true`, `"type": "module"`, `"test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js"`, exact dev dependencies `@jest/globals`, `jest`, `fast-check`, `js-yaml` at the same versions as `tests/postdeploy-verify` when implemented (today 30.5.2, 30.5.2, 4.10.2, 4.3.2), and the same `minimatch` override.
- `package-lock.json` committed, created with `npm install` once, then `npm ci` everywhere.
- `jest.config.js` (ESM): `testEnvironment: 'node'`, `testMatch: ['**/*.jest.mjs']`, `testPathIgnorePatterns: ['/node_modules/']`, `transform: {}`.
- All suites become `*-tests.jest.mjs` or `*-property-tests.jest.mjs` under `unit/` and `property/`. The old `.test.js` files and the CommonJS config are deleted.
- The package has no lint or audit step. Both belong to the prune spec (D1, D16).

Push 1 uses an interim CommonJS form of this package (Section 6.6). The final form above lands in push 2.

### 6.2 Stale tests (D10)

- Landing page: replace "no `<script` at all" with "no `<script src=...>`", allow inline scripts, keep the framework check. Replace "has `<style>`" with "every `<link rel="stylesheet">` href resolves to an existing file under `src/static/public/`".
- Settings loader: beta expects `{ ...default, ...beta }` computed from `settings.json`, like the prod test.

### 6.3 Copy-based suites (D9)

A shared helper `helpers/run-script.mjs` (JSDoc, `// >!` comments):

1. Creates a temp root with `mkdtempSync`, symlinks `application-infrastructure` to the real directory, and lays out fixtures (`docs/end-user/<dir>/*.md`, `build/staging/...`).
2. Writes stub `aws` and `pandoc` executables and a `node` symlink into a stub dir. The `aws` stub answers from env (`STUB_*`) and logs arguments. The `pandoc` stub writes `<html><head><title>$title</title></head><body>` + input + `</body></html>` to `--output`, enough for the real `sed` passes.
3. Runs `execFileSync('bash', [scriptPath], { cwd: root, env: allowlistedEnv, timeout })` and returns status, stdout, stderr, the stub log, and the output tree.
4. Removes the temp root in `afterEach`/`afterAll`.

The environment rules in Section 4.1 apply to every call.

| Old suite | New test of the real script |
|-----------|-----------------------------|
| `stack-name-derivation` | Run `01` with generated `PREFIX`/`PROJECT_ID`/`STAGE_ID` (≤10 runs); the stub log shows `--stack-name ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application`; `env.sh` holds the stub IDs |
| `output-isolation` | Run `02` and `03`; every written file is under `build/staging/<own dir>`; `docs/end-user` is unchanged (hash before and after) |
| `path-mapping`, `directory-filtering` | Run `03` with `PUBLIC_DOC_DIRS` including a missing dir and with excluded dirs present; output paths and the WARN line match |
| `link-rewriting`, `duplicate-h1-removal` | Run `03` on fixtures; `README.md` and `.md`/`.md#` links are rewritten; only the first H1 is removed; breadcrumb and footer are injected |
| `consolidation` | Run `04` with stub `aws`; `build/final` holds api-docs, markdown-docs, public assets, and `openapi.json` without collisions; `s3 sync` was called on the stub with `--delete` and the fake bucket |
| `script-tag-case-bug`, `script-tag-case-preservation` | Deleted (they test another test's regex) |

### 6.4 Convention checks (D11)

`error-handling` discovers `postdeploy-scripts/[0-9][0-9]-*.sh` by glob, so `05` and any future script are included. For every script: file exists, `set -euo pipefail`, the log prefix derived from the file name (`[05-verify-deployment]` for `05`), and `bash -n` passes. For scripts with `ERROR:` lines (today `01` to `04`): each goes to stderr. `05` has none by design and is not required to. Env-var checks for `01` and `04` stay. A test fails when a script exists that the expectations table does not list, so a new script gets reviewed. The verifier package keeps its own checks of `05`; the small overlap is accepted.

### 6.5 Pipeline step and its guards (D7, D12)

In `buildspec-postdeploy.yml` `pre_build`, after the verifier's `NODE_ENV=test npm test` and its `cd`, as separate list items:

```yaml
      # Post-deploy scripts: install pinned test dependencies and test the scripts and
      # helpers before any of them runs (NODE_ENV=production requires --include=dev)
      - echo "--- Testing Post-Deploy Scripts ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"
      - npm ci --include=dev
      - NODE_ENV=test npm test
      - cd "$CODEBUILD_SRC_DIR"
```

This placement keeps `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs:81-109` valid with no change: the verifier's `npm ci --include=dev` is still the first one in `pre_build`, its `NODE_ENV=test npm test` still follows it directly, and the last `pre_build` command is still `cd "$CODEBUILD_SRC_DIR"`.

Guards, both added in push 2:

- **This package** (`buildspec-structure`): the block above exists as consecutive commands, comes after the verifier's block, is the last block in `pre_build`, and does not appear in `build`.
- **Cross-guard in the verifier package** (one new test in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`): the four commands from `cd ".../tests/postdeploy"` to `cd "$CODEBUILD_SRC_DIR"` exist, consecutive, after the verifier's tests. Match the `cd` line by exact string. `includes('tests/postdeploy')` also matches the verifier's own `postdeploy-verify` path.

### 6.6 Autonomous execution and verification

The owner wants agents to run this spec's tasks without the owner. Decisions D2, D3, D5, D13, D14, and D15 govern this section.

**Permissions (D2).** Agents may:
- commit on `dev`, merge `dev` into `test`, and push `dev` and `test` to `origin` (CodeCommit, the pipeline source). Never push to `github`, `beta`, or `main`; never force-push, rebase pushed commits, or rewrite history.
- call read-only AWS APIs with `--profile "$PROFILE" --region "$REGION"`: `codepipeline list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`; `codebuild batch-get-builds`; `logs describe-log-streams`, `get-log-events`, `filter-log-events`; `cloudformation describe-stacks` for `APPLICATION_STACK_NAME`, the pipeline stack, and `NETWORK_STACK_NAME`. No write, delete, start, retry, or deploy call. Re-running a pipeline requires a push.
- send HTTP GET/HEAD to `https://${CLOUDFRONT_DOMAIN}` and the one unkeyed MCP request in step 7 below to `MCP_ENDPOINT`.

**Secrets (D3).** `.env` is git-ignored. Load it with `set -a; . ./.env; set +a`, never `set -x`, never print it. Records refer to variables by name only. No value from `.env`, including `TEST_MCP_API_KEY`, goes into commits, test output, or `VERIFICATION.md`. The revived tests never read `.env`. No step in this spec uses `TEST_MCP_API_KEY` (D14).

**Commits.** Messages start with `0-0-8-revive-postdeploy-tests:`, as other specs do. Stage explicit paths only.

**Push contents (D13).**

- **Push 1, expected red.** Only these changes:
  - `tests/postdeploy/package.json`: the exact dev dependencies and `minimatch` override from Section 6.1, `"test": "node ./node_modules/jest/bin/jest.js --config jest.config.js"`, and no `"type"` field, so the CommonJS suites still load.
  - `tests/postdeploy/jest.config.js`: CommonJS as today, with `modulePaths` removed. `testMatch` unchanged.
  - `tests/postdeploy/package-lock.json`.
  - The `buildspec-postdeploy.yml` block from Section 6.5.
  - No suite changes, so the three stale tests fail.
- **Push 2, expected green.** Everything else: the ESM package form (Section 6.1), the conversion of all suites, the stale-test fixes, the rewritten and deleted suites, the run helper, the convention checks, both buildspec guards, the docs and release-tooling lists (Section 4.2), and the `CHANGELOG.md` v0.0.8 entry.

**Local phase.** Before running Jest, check for stray Jest processes (`ps aux | grep -E "jest" | grep -v grep`) and leave other agents' processes alone. Never call `npm test` from inside a test.

Before push 1:
1. Baseline: run the Reproduce command from `ISSUE.md`; expect 3 failed, 116 passed.
2. In `tests/postdeploy`: `npm ci --include=dev && timeout 300s node ./node_modules/jest/bin/jest.js --config jest.config.js --ci`; expect the same 3 failures and 116 passes.
3. In `tests/postdeploy-verify`: `npm ci --include=dev && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`; expect all pass with the new buildspec block.

Before push 2:
1. In `tests/postdeploy`: `npm ci --include=dev && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js`; expect 0 failures. Run `tests/postdeploy-verify` as above; expect 0 failures, including the cross-guard.
2. Mutation spot checks, each reverted with `git restore <file>` on a file with no other uncommitted change: drop the `README.md` rewrite `-e` line in `03`; change `-application` to `-app` in `01`; remove `--delete` from `04`; remove `set -euo pipefail` from `02`; delete the new block from `buildspec-postdeploy.yml` (both guards must fail). Each must fail at least one test. Run both packages once more after restoring.
3. Security check: run the `04` test with a fake `S3_STATIC_HOST_BUCKET` and a dummy `AWS_ACCESS_KEY_ID` exported in the parent shell; the stub log must show the sync call.

**Pipeline phase.** From the repository root:

```bash
set -a; . ./.env; set +a          # never set -x
PIPELINE_NAME="${PIPELINE_ARN##*:}"
AWS_ARGS=(--profile "$PROFILE" --region "$REGION")
```

0. **Order precondition (D5), before push 1 only.** `git fetch origin`. Push 1 waits until the prune spec's Build-loop gate is on `test`: `git log --oneline origin/test -- application-infrastructure/buildspec.yml` shows a commit whose message starts with `0-0-8-prune-tests-and-ensure-automation:`, and the newest pipeline execution that contains it ended `Succeeded`. If not, finish the local phase, commit on `dev` locally, push nothing (a pushed `dev` would ride along in the prune agent's next merge to `test`), and stop with a report. The owner then decides whether to wait or to release the order (Section 6.7).
1. **Idle check.** `aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 "${AWS_ARGS[@]}"`. If the newest is `InProgress` or `Stopping`, poll every 60 s for up to 30 min. If still busy, stop and report.
2. **Ride-along check.** After `git fetch origin`, `git diff --stat origin/test origin/dev` may list only this spec's files, files under `.kiro/specs/`, and `CHANGELOG.md`. If another spec's changes under `application-infrastructure/` or to repository configuration would ride along into `test`, stop and report.
3. **Git.** On `dev`, `git merge --ff-only origin/dev`; stage explicit paths only (never `git add -A`; never `TODO.md`, `.env`, or other specs' files); check `git diff --cached --stat`; commit; `git push origin dev`; `git switch test`; `git merge --ff-only origin/test`; `git merge --no-edit dev`; `git push origin test`; `git switch dev`. On a conflict: `git merge --abort`, switch to `dev`, record, stop. If the sandbox refuses `git push`, stop and hand the push to the owner (Section 6.7).
4. **Wait.** Poll `list-pipeline-executions` every 60 s for up to 30 min until the execution whose `sourceRevisions[0].revisionId` equals the pushed `test` SHA is `Succeeded`, `Failed`, `Stopped`, or `Superseded`. If `Superseded`, report which revision replaced it and stop.
5. **Find the PostDeploy build.** `aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter pipelineExecutionId=<id> "${AWS_ARGS[@]}"`, take the PostDeploy action's `output.executionResult.externalExecutionId`, then `aws codebuild batch-get-builds --ids <id> "${AWS_ARGS[@]}"` for `phases[].phaseType/phaseStatus` and `logs.groupName/streamName`.
6. **Read the log.** `aws logs get-log-events` on that stream. Parse the section between `--- Testing Post-Deploy Scripts ---` and the next phase line. Copy only these lines into `VERIFICATION.md`: the section header, `PASS`/`FAIL` lines, `Tests:` and `Test Suites:` summaries, `Phase complete:` lines, and `[0N-...] INFO:` lines.
7. **Expected results.**
   - **Push 1 (red), resolves R1:** pipeline `Failed` at PostDeploy; Build and Deploy stages `Succeeded`; `PRE_BUILD` `FAILED`; `BUILD` not run (no `[01-export-api-spec]` line in the stream); the static site and verifier sections passed; the new section shows `Tests: 3 failed, 116 passed, 119 total` with the three known tests.
   - **Push 2 (green), resolves R2:** pipeline `Succeeded`; the new section shows `Test Suites: 0 failed` with the expected suite count; `[04-consolidate-and-deploy] INFO: Deployment complete`; `[05-verify-deployment]` core summary with 0 failed. Then `curl -sS -o /dev/null -w '%{http_code}' --max-time 20` on `/`, `/docs/api/`, and `/docs/tools/` at `https://${CLOUDFRONT_DOMAIN}` each return 200, and one unkeyed `server/discover` POST to `MCP_ENDPOINT` returns 200.
8. **On an unexpected result (D15).**
   - Push 1 red inside the new section for a different reason caused by this change (for example `npm ci` failed): R1 is still shown, because the failing list item failed `PRE_BUILD` and skipped `BUILD`. Record it and fix it in push 2. No corrective push 1.
   - Push 1 green, or red outside the new section: R1 is not shown, or the failure is not this change's. Stop and report.
   - Push 2 not green and caused by this spec's change (the new section, a buildspec parse error, a changed doc output): fix on `dev`, re-run the local phase, and push again. At most 3 corrective pushes, then stop and report.
   - Not caused by this change (Build or Deploy failure, a `05` core failure on unchanged checks, a verifier or static-site test failure): record the evidence and stop. Do not fix unrelated code.
9. **Record.** Write `VERIFICATION.md` in this spec directory with commit SHAs, execution IDs, durations, phase statuses, and the filtered lines. Commit it on `dev` and push `dev` only; a documentation-only commit does not need another `test` run.

### 6.7 Tasks that still need a human

- Pushing, if the agent sandbox refuses `git push` (happened before). The agent stops with the commits ready and the exact commands.
- Deciding whether to wait or release the order if the prune spec's Build-loop gate is not on `test` when push 1 is ready (step 0).
- Promotion to `beta` and `main`, which agents never do.
- Any AWS write: none is planned. If a run shows one is needed (for example the PostDeploy project lacks something), the agent stops and reports.
- The `TODO.md` line update ("fold into prune-tests-and-ensure-automation" no longer applies, D4), because the file holds the owner's uncommitted edits. The final report suggests the new wording.

### 6.8 Handover to `0-0-8-prune-tests-and-ensure-automation`

The prune spec needs from this spec (dispositions in D16):
- **Manifests:** `application-infrastructure/tests/postdeploy/package.json` and `package-lock.json` (npm, dev dependencies only), for its Dependabot entry and its dev-scope `npm audit` policy.
- **PostDeploy `pre_build` block:** the exact block in Section 6.5. `pre_build` then runs three packages, in order: `src/static`, `tests/postdeploy-verify`, `tests/postdeploy`. The block has no lint or audit lines; the prune spec adds them under its own policy, in its own commit.
- **Tests that pin the block:** this package's `buildspec-structure` suite and the cross-guard in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` (D12). When the prune spec adds lines to this block or reorders `pre_build`, it updates both and keeps the cross-guard. Any step it adds must keep the last `cd "$CODEBUILD_SRC_DIR"` and must not put an `npm ci --include=dev` before the verifier's (Section 3), unless it updates those assertions too.
- **Lint:** `tests/postdeploy` belongs on the prune spec's list of packages to lint outside the Lambda packages (D1, S3). The prune plan accepts this (its L12) and decides the lint method in its Q15.
- **`docs/developer/testing.md`:** list `tests/postdeploy` with its command and the Linux-only note.
- **`--ignore-scripts`:** S2 covers `tests/postdeploy` with the other test packages.
- **ISSUE link:** the prune ISSUE links `0-0-7-revive-postdeploy-tests`; the spec is `0-0-8-revive-postdeploy-tests`. The prune plan already notes this.
- **Marker comments:** the prune plan proposes `# <spec-name>` comments on buildspec entries. This spec does not add one. If the prune spec adopts them, it adds the marker to this block.
- **Order (D5):** prune's Build-loop gate, then this spec, then the rest of the prune spec, which plans against this spec's final buildspec and package.

### Alternatives considered

- **Revive as-is with only package fixes.** Leaves 9 suites that cannot fail and two that test a test. Rejected by the issue's expected behavior.
- **Refactor the shell scripts into sourceable function libraries.** Edits deployed scripts that run with S3 write access, for a test-only goal. The stub approach tests the scripts unchanged.
- **Merge into `tests/postdeploy-verify`.** One toolchain fewer, but it widens the verifier package's scope and the D1 boundary (D6).
- **Build stage instead of, or as well as, PostDeploy.** Blocks Lambda deploys for docs-only problems and has no Pandoc (D7).
- **Push 1 with the full ESM conversion and the stale tests unfixed.** Also proves R1, but a larger red commit; a conversion mistake would blur which failure the run shows.
- **Real Pandoc in tests.** Available in PostDeploy, not locally. The stub keeps tests deterministic and local; the green pipeline run exercises real Pandoc through `03`.

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Env scrubbing and stub-call assertions in the run helper | Include | Required for running `04` safely in CodeBuild | S | L |
| Glob-based script discovery and `bash -n` for all scripts | Include (D11) | Catches a new script and syntax errors | S | L |
| Cross-guard for the new step in the verifier's buildspec tests | Include (D12) | A gate cannot guard its own presence | S | L |
| Docs and release tooling lists (`ARCHITECTURE.md`, admin-ops page, `release-process.md`, `prepare-release` skill, `CHANGELOG.md`) | Include | Keeps the hand-maintained suite lists true | S | L |
| S1. Build-stage loop does not fail on `npm test` failure | Spin off, confirmed (D16): stays with the prune spec, which lands it first (D5) | Proven by lint spec; affects every Lambda package | M | M |
| S2. `npm ci --ignore-scripts` for dev-only test packages in CodeBuild | Spin off, confirmed (D16): prune spec's audit and supply-chain work | Reduces install-time code with pipeline credentials; needs a check that Jest still works | S | M |
| S3. Prune spec fixes its ISSUE link and adds `tests/postdeploy` to its lint and `testing.md` lists | Spin off, confirmed (D16): passed to the prune spec (Section 6.8) | Owned there by D1 | S | L |
| Dev-dependency `npm audit` and Dependabot for `tests/postdeploy` | Owned by the prune spec (D1) | Section 6.8 hands over the manifests | S | L |
| Duplicate usage-line test across both packages | Note | Harmless | S | L |
| `index.html` links `../css/index.css` from the site root | Note | Resolves to `/css/index.css` in browsers; the new link test checks the file exists | S | L |
| PostDeploy buildspec has no npm `cache:` | Note | ~10-20 s per run; upstream project settings are not ours to change | S | L |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A rewritten test runs the real `aws s3 sync --delete` in CodeBuild | Allowlisted env, stub-first `PATH` without the real CLI's directory, fake bucket, stub-call assertions, explicit security test (Sections 4.1, 6.6) |
| New `pre_build` step breaks the verifier's buildspec tests | Place it after the verifier step and end with `cd "$CODEBUILD_SRC_DIR"`; run `tests/postdeploy-verify` locally before each push |
| A failing docs-tooling test skips `05` for that deployment | Accepted trade-off, same as the verifier's tests; the pipeline fails and blocks promotion |
| Push 1 red run leaves the `test` site unrefreshed for about 10 minutes | Test stage only; the stack and site from the previous run keep serving; push 2 follows directly |
| Another agent pushes to `test` during a run (`SUPERSEDED`) | Order D5, idle check, match executions by source SHA, stop on `Superseded` |
| Another spec's unverified change rides along in the `dev` to `test` merge | Ride-along check before each push (Section 6.6 step 2) |
| Between push 1 and push 2, `dev` and `test` hold the deliberately red commit, so another spec's run in that window fails at PostDeploy | Push 2 follows push 1 directly; the prune spec's own idle and ride-along checks see this spec's commits; this spec's `VERIFICATION.md` records the window |
| The prune spec's Build-loop gate exposes a failing Lambda test, so Build fails and PostDeploy never runs | D5 waits for a `Succeeded` run of that gate; a later Build failure is "not caused by this change": stop and report |
| The prune spec later edits this block or the verifier's buildspec test and drops the cross-guard | Handover in Section 6.8 names both pinning tests |
| Real-script tests depend on GNU tools | Linux-only note in docs; CodeBuild and this workstation are Linux |
| Pinned versions drift from the verifier's | Same versions at implementation; `audit-update-npm-packages` covers every `package.json` |
| Spawning property tests slow the build | ≤10 runs, per-spawn timeouts ≤30 s, `timeout 300s` locally |
| Secret leaks into records | D3 rules; no key use (D14); filtered log lines only |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Scope boundary with `0-0-8-prune-tests-and-ensure-automation`.** This spec owns `application-infrastructure/tests/postdeploy/`: its pinned dev dependencies and lockfile, test script and Jest config, the stage and buildspec step that run it, the three stale tests, the nine copy-based suites, the convention checks for `05-verify-deployment.sh`, and the `*.jest.mjs` conversion. The prune spec owns `tests/kiro-skills`, `tests/unit/models`, the read-function skipped, dead, and one-off tests, Python tests, Dependabot, `npm audit` coverage (including for `tests/postdeploy`), lint outside the Lambda packages, and `docs/developer/testing.md`. One addition from D12: this spec adds one test to `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` | Set by the owner so the two plans do not conflict |
| D2 | **Autonomous execution.** Agents run this spec's tasks and verify them on `test` without the owner. Allowed: commits on `dev`, merging `dev` into `test`, pushing both to `origin`; read-only AWS calls with `PROFILE` and `REGION` (CodePipeline, CodeBuild, CloudWatch Logs, CloudFormation describe for the application, pipeline, and network stacks); HTTP and MCP requests to the test stage. Not allowed: anything beyond `test`, force pushes, history rewrites, pushes to `github`, any AWS write, delete, start, retry, or deploy call. Loop: idle check, push, poll every 60 s up to 30 min, inspect the PostDeploy build and log, then fix on `dev` and repeat up to 3 corrective pushes, then stop and report. Failures not caused by this change are reported, not fixed. Human-only tasks are listed in Section 6.7 | Set by the owner |
| D3 | **Secrets.** `.env` values are never printed, logged, committed, or written into PLAN, requirements, design, tasks, test output, or `VERIFICATION.md`. Refer to variables by name. Load `.env` with `set -a; . ./.env; set +a`, never `set -x`. The revived tests never read `.env` | Set by the owner; matches secure-coding steering |
| D4 | **Q1 = A. Own spec.** This spec is implemented and verified on `test` as its own spec, not folded into the prune spec. The prune spec takes the handover in Section 6.8 | Owner's answer. Cohesive change with its own red and green pipeline proof |
| D5 | **Landing order with the prune spec.** (1) the prune spec's Build-loop gate (`buildspec.yml` only), (2) this spec, (3) the rest of the prune spec. This spec does not depend on step 1: it edits `buildspec-postdeploy.yml` and the `tests/postdeploy` package, not `buildspec.yml`. Its local work can start at any time; only its first push to `test` waits for step 1 (Section 6.6 step 0). **Reconciliation note for the owner:** this plan's Q1 = A ("implemented and verified first") and the prune plan's Q1 = B ("interleave: Build-loop gate first, then revive, then the rest") read together as this order. "First" here means before the rest of the prune spec. The wait keeps a red Build stage from step 1 from hiding this spec's PostDeploy results | Combines both owners' answers. Step 1 changes a different buildspec, so there is no edit conflict, and steps 2 and 3 never edit `buildspec-postdeploy.yml` at the same time |
| D6 | **Q2 = A. Own package.** `tests/postdeploy` stays a separate package mirroring `tests/postdeploy-verify` (Section 6.1) | Owner's answer. Matches D1; costs one `npm ci` (about 15 s) per run and one Dependabot entry |
| D7 | **Q3 = A. PostDeploy `pre_build`,** after the verifier's tests, as separate list items (Section 6.5). Not in the Build stage | Owner's answer. Gates the stage where every tested file takes effect; same choice the smoke spec made for the verifier's tests |
| D8 | **Q4 = A. Convert all suites to ESM `*.jest.mjs`,** with one `testMatch`. The conversion lands in push 2; push 1 uses an interim CommonJS config (D13) | Owner's answer. Workspace test rule and the sibling package's layout |
| D9 | **Q5 = A. Rewrite seven copy-based suites against the real scripts** with the stub runner, and delete `script-tag-case-bug` and `script-tag-case-preservation` (Section 6.3). The scripts are not modified | Owner's answer. Real coverage of `01` to `04`; the deleted pair tested another test's regex, and `src/static/tests/external-scripts-pinned.jest.mjs` covers the page's scripts |
| D10 | **Q6 = A. Re-aim the three stale tests at current intent** (Section 6.2) | Owner's answer. The page and settings changes were deliberate owner commits; the new CSS-link check catches a broken stylesheet path |
| D11 | **Q7 = B. Glob all `NN-*.sh` scripts** for the convention checks; the `ERROR:`-to-stderr rule applies only to scripts that have `ERROR:` lines; an unlisted script fails a test (Section 6.4) | Owner's answer (the recommended option). Verified: all five scripts have strict mode and their own prefix, and only `05` has no `ERROR:` lines |
| D12 | **Q8 = A. Cross-guard.** This package asserts its own block and the verifier's block before it; one new test in `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs` asserts this spec's block exists (Section 6.5) | Owner's answer as written in this plan. Each gate protects the other. The prune spec will edit that file later and keeps the test (Section 6.8) |
| D13 | **Q9 = A. Natural red, then green.** Push 1 adds only the dependencies, lockfile, interim CommonJS test script and config, and the buildspec block, with the suites unchanged, and expects PostDeploy `PRE_BUILD` `FAILED`, `BUILD` not run, and exactly the three known failures. Push 2 adds everything else and expects green (Section 6.6) | Owner's answer. With D8, push 1 needs the interim config because the final ESM `testMatch` would find no suites and `"type": "module"` would break the CommonJS files. Push 1 resolves R1; push 2 resolves R2 |
| D14 | **Q10 = A. One unkeyed `server/discover` request** after the green run. `05`'s keyed core checks in the PostDeploy log cover the keyed paths. No step uses `TEST_MCP_API_KEY` | Owner's answer. No key handling in this spec |
| D15 | **Q11 = A. Limits.** Poll every 60 s; wait up to 30 min for an idle pipeline and up to 30 min per execution; at most 3 corrective pushes after push 2's first failure; stop on `Superseded` and on failures not caused by this change | Owner's answer. Observed runs take 7.5 to 9 minutes |
| D16 | **Q12. Spin-offs confirmed as listed.** S1 (Build-loop gate) stays with the prune spec and is step 1 of D5. S2 (`npm ci --ignore-scripts` for dev-only test packages, including `tests/postdeploy`) goes to the prune spec's audit and supply-chain work. S3 (prune ISSUE link, `tests/postdeploy` on its lint and `testing.md` lists) is passed to the prune spec through Section 6.8. No issues are created by this spec | Owner's answer |

## 10. Open questions and recommendations

No open questions.
