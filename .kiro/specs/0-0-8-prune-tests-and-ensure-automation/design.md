# Design Document

## Overview

This design makes every test either gate a pipeline stage or appear in one documented allowlist, and puts every package under Dependabot and a gating `npm audit`. It lands in two phases with the sibling spec `0-0-8-revive-postdeploy-tests` (revive) between them.

- **Phase 1** is one gate commit (two `|| exit 1` suffixes per Build loop, one test fix, one test deletion), a probe commit that fails on purpose, and a revert. Two pushes to `test` prove the gate: red, then green.
- **Phase 3** prunes and maps the dead and skipped tests, lets Lambda packages discover `*.jest.mjs`, renames `tests/kiro-skills` to `tests/repo-checks`, adds lint, `--ignore-scripts`, and an all-scope audit to every package outside the Lambda loops, adds two Build entries, replaces `.github/dependabot.yml`, adds a report-only CDN check to `prepare-release`, adds the Guard test, rewrites the login test, and updates the docs. One push to `test` proves it.

[requirements.md](requirements.md) says what must be true and is the source of truth. [PLAN.md](PLAN.md) holds the evidence and the locked decisions L1 to L23. This document says what changes in each file, how each step is checked, and how the agent runs both phases unattended.

### Design principles

1. **Fail closed, one line at a time.** Inside a multi-line command entry, each gating command carries its own `|| exit 1`. Separate list items gate by themselves, because CodeBuild fails the phase on the first list item that exits non-zero (L17, Requirement 3).
2. **Prove the gate in the pipeline, not only by reading it.** One red run with a known failure, then a green run (L13, L23).
3. **No silent coverage loss.** Nothing skipped is deleted before the Coverage map gives it a disposition (L6).
4. **Each package lints, tests, and audits itself in its own block** (L12, L20).
5. **Read-only outside git.** The only actions with effects outside the working tree are `git push origin dev` and `git push origin test` (L1).
6. **No `.env` value leaves the shell.** Values are read from the environment, compared, and masked; records use variable names and expressions (Requirement 18, OD1).

### What is not designed here

`no-undef` in the Lambda ESLint configs and the `fail(...)` calls (L16); `npm audit fix --force` after the tests and `npm install` in the Function loop (L17); everything revive owns in `tests/postdeploy/` beyond lint, `--ignore-scripts`, audit, and the buildspec-test updates (L2); the `atlantis-mcp:Allow` tag check (`0-0-8-check-bucket-access-tag`) and rate-limit changes (`0-0-8-rate-limit-record-shared-across-tiers`); an ESLint HTML plugin; a `pip` Dependabot block; promotion past `test`.

### Re-check at design time (2026-12-11, `dev` at `6714bc0`)

| Check | Result |
|-------|--------|
| Function loop, Layer loop | `buildspec.yml:68-101` and `:105-133`. Test lines `:83`, `:117`; production audit `:98`, `:128`; `rm -rf __tests__ tests coverage node_modules` at `:86`, `:120`; `write_release_version.py` at `:60`; `cd "$CODEBUILD_SRC_DIR/application-infrastructure"` at `:138`; artifact `application-infrastructure/**/*` at `:193-195` |
| PostDeploy `pre_build` | Static block `buildspec-postdeploy.yml:48-60` (install `npm install --include=dev` at `:51`), verifier block `:64-68`. Every command is its own list item |
| Verifier buildspec test | `tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`: `it` at `:81` (finds installs at `:83`, `:88`), `it` at `:97` (install at `:98`, adjacency at `:102`, last command at `:103`, static-before-verifier at `:106-108`) |
| Dependabot | Commented `github-actions` block `:9-13`; npm entry for `/application-infrastructure/src/` at `:16-19` |
| Lambda Jest configs | All 8 are CommonJS; `testMatch` at `:4`, `testPathIgnorePatterns` at `:5`; `s3-vectors-provisioner` has no `/tests/performance/` entry |
| Lambda `test` scripts | `jest` in 4 packages, `jest --passWithNoTests` in `s3-vectors-provisioner` and the three layers. `@jest/globals` 30.4.1 is installed in all 8 as a dependency of `jest` |
| Phase 1 test lines | `handler-event-dispatch.test.js:265` (`context = buildContext()`), pattern at `:253`; `cache-scenarios.test.js` `describe('Cache Performance')` at `:439`, timing test `:440-466`, kept test at `:468` |
| `package.json` files | 12, as listed in the glossary; no other `package.json` outside `node_modules` |
| Test-looking files outside packages | Only `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` |
| Skip calls | `describe.skip(` in the six suites, `it.skip(` at `s3-templates-dao.test.js:251,397,423`, and `describe.skip` as a value in the smoke file (`:138`). A naive `xit(` search also hits `process.exit(` in `read-function/tests/index.test.js:6` |
| Python unit tests | `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'` from the repository root: `Ran 127 tests`, `OK`, no file changed. `test_detect_release_transition.py` creates temporary git repositories, so it needs `git` on `PATH` |
| `npm audit` scope under `NODE_ENV=production` (npm 12.2.0, `tests/kiro-skills`) | Plain `npm audit`: 0 findings. `--include=dev`: 17 moderate, the same as plain `npm audit` with `NODE_ENV` unset |
| ESLint 10.14.0 outside the run directory | `eslint . ../../scripts` from the package directory exits 2 (no config found for the outside file); with `--config` the outside files are reported as ignored. Run from the common parent with `--config <package>/eslint.config.js <package> <scripts>`, both directories are linted |
| jsdom redirect observation | In `src/static`'s Jest 30 jsdom environment, assigning `window.location.href` to the current URL reports nothing, and assigning any other URL reports `Not implemented: navigation` through `console.error`. `jest.spyOn(globalThis, 'setTimeout')` after `jest.useFakeTimers()` records `(callback, 2000)` |
| Cited documentation lines | `release-process.md:30`, `:43`, `:144`, `:173`; `code-style.md:46`; `ARCHITECTURE.md:928-931`, `:940`; `CONTRIBUTING.md:55-61`; `documentation-semantic-search.md:114`, `:130-143`; `DEPLOYMENT.md:258-281`; `SKILL.md:36`; `skill-format-conformance.property.test.js:33`, `:53` (`SKILLS_ROOT`) |
| CDN pins | `REDOC_VERSION` at `resolve-and-render-spec.js:22`; the Cognito SDK tag at `login:56`, `forgot-password:100`, `register:114`, `profile:156`, all `6.3.22` |

## Architecture

### Build stage `pre_build` after each phase

```mermaid
flowchart TD
    PY["P3: python3 -m unittest discover (127 tests)"] --> RC["P3: tests/repo-checks: npm ci --ignore-scripts, lint, test (guard test on the full source), audits, rm -rf node_modules"]
    RC --> RV[write_release_version.py]
    RV --> FL
    subgraph FL["Function loop, then Layer loop (per package)"]
        I[npm install / npm ci --include=dev] --> L["npm run lint || exit 1"]
        L --> T["P1: NODE_ENV=test npm test || exit 1"]
        T --> AC["P3: npm audit --include=dev --audit-level=critical || exit 1"]
        AC --> AH["P3: npm audit --include=dev --audit-level=high || echo WARN"]
        AH --> R[rm -rf __tests__ tests coverage node_modules; install --omit=dev]
        R --> F[npm audit fix --force --omit=dev]
        F --> AP["P1: npm audit --omit=dev --audit-level=high || exit 1"]
    end
    FL --> SSM[generate-put-ssm.py calls]
```

P1 marks a Phase 1 change, P3 a Phase 3 change. Any failing step stops `PRE_BUILD`, so `BUILD` (packaging) and the deploy do not run. The repo-checks entry runs before the Function loop (OD3), so the Guard test sees every Lambda package's `tests/` directory.

### PostDeploy `pre_build` after Phase 3

```mermaid
flowchart LR
    S["src/static: npm ci --ignore-scripts, lint, test, audit fix + prod audit, all-scope audits"] --> V["tests/postdeploy-verify: npm ci --ignore-scripts, lint (itself + postdeploy-scripts), test, all-scope audits"]
    V --> P["tests/postdeploy (revive's block): npm ci --ignore-scripts, lint, test, all-scope audits"]
    P --> B["build: scripts 01 to 05"]
```

### Landing order (L4, L23)

```mermaid
sequenceDiagram
    participant A as This spec's agent
    participant R as Revive agent
    participant T as origin/test + pipeline
    A->>T: Push 1: gate + probe (expected red)
    A->>T: Push 2: revert (expected green) = end of Phase 1
    A->>A: Phase 1 record, pushed to dev only
    R->>T: Revive's pushes (its step 0 waits for the green run above)
    A->>A: C1 to C5 committed locally, nothing pushed (OD2)
    R->>R: Revive record on origin/dev = revive finished
    A->>A: Gate task: check revive finished, then Sync origin/dev into dev
    A->>A: C6 to C8 on revive's result
    A->>T: Phase 3 push (expected green)
    A->>A: Phase 3 record and CHANGELOG, pushed to dev only
```

## Conventions used in every step

- Paths are relative to the repository root. `LAMBDA=application-infrastructure/src/lambda`, `INFRA=application-infrastructure`.
- **Two kinds of shell.** A *test shell* runs lint, tests, and audits and never loads `.env`, so no test process inherits a `.env` value. An *AWS shell* loads `.env` (Runbook R0) and runs only git, AWS, `curl`, and the scan. Each tool call starts a new shell, so every command block sets up again.
- Every command that can hang runs under `timeout`. Jest runs from a shell, never from inside a test.
- Every buildspec entry this spec adds or edits carries the Marker comment `# 0-0-8-prune-tests-and-ensure-automation`.
- **Revive files** and **Sync** are defined in the glossary of [requirements.md](requirements.md). No Phase 3 commit made before revive is finished changes a Revive file (Requirement 1.6).
- Every commit message starts with the Spec prefix `0-0-8-prune-tests-and-ensure-automation:` and is written to a temporary file used with `git commit -F`, so the secrets scan can read it (Runbook R1).
- Package lists used in commands:

```bash
LAMBDA_PKGS="auth-function cleanup-function doc-indexer read-function s3-vectors-provisioner layers/doc-ai-common layers/search-common layers/tier-common"
OTHER_PKGS="src/static tests/postdeploy-verify tests/postdeploy tests/repo-checks"   # under application-infrastructure/, Phase 3
```

## Phase 1 (Requirements 1 to 4)

### 1.1 Test fixes (Requirement 2)

**`auth-function/tests/unit/handler-event-dispatch.test.js`**, test "should NOT call postConfirmationHandler for an API Gateway event". Replace:

```javascript
      const event = buildApiGatewayEvent('POST', '/mcp/auth/key/regenerate');
      mockRoutesProcess.mockResolvedValue(undefined);
      await handler(event, context = buildContext());
```

with:

```javascript
      const event = buildApiGatewayEvent('POST', '/mcp/auth/key/regenerate');
      const context = buildContext();
      mockRoutesProcess.mockResolvedValue(undefined);
      await handler(event, context);
```

This is the form at `:253`. Nothing else in the test changes.

**`read-function/tests/unit/lambda/cache-scenarios.test.js`.** Delete the whole `test('should be faster on cache hit than cache miss', …)` block (`:440-466`). Keep `describe('Cache Performance', () => {` (`:439`), the test "should handle concurrent requests efficiently" (`:468`), and the closing braces. Check with `git diff --stat` (one file, deletions only) and `npm run lint` (no blank-line error left behind).

### 1.2 Build-loop gate (Requirement 3)

Function loop, lines `:82-83` and `:95-98` become:

```yaml
          # Run Test under test environment
          # 0-0-8-prune-tests-and-ensure-automation
          # >! CodeBuild judges a multi-line entry by its last command, so a command in the
          # >! middle of this loop fails the build only through its own `|| exit 1`.
          NODE_ENV=test npm test || exit 1
```

```yaml
          # Gate on production dependencies only. Dev dependencies (jest, babel, etc.)
          # are removed above and never deployed, so their advisories must not fail the
          # build. This matches the --omit=dev scope of the audit fix on the line above.
          # 0-0-8-prune-tests-and-ensure-automation
          # >! Fails the build through `|| exit 1`, as the test line above does.
          npm audit --omit=dev --audit-level=high || exit 1
```

Layer loop, lines `:116-117` and `:126-128` get the same comments and suffixes at the layer loop's indentation (14 spaces):

```yaml
              # Run Test under test environment
              # 0-0-8-prune-tests-and-ensure-automation
              # >! CodeBuild judges a multi-line entry by its last command, so a command in the
              # >! middle of this loop fails the build only through its own `|| exit 1`.
              NODE_ENV=test npm test || exit 1
```

```yaml
              # Gate on production dependencies only (dev deps are removed and never
              # deployed); matches the --omit=dev scope of the audit fix above.
              # 0-0-8-prune-tests-and-ensure-automation
              # >! Fails the build through `|| exit 1`, as the test line above does.
              npm audit --omit=dev --audit-level=high || exit 1
```

Nothing else in `buildspec.yml` changes: `npm run lint || exit 1` stays before the tests, and `npm install --include=dev` and `npm audit fix --force --omit=dev` stay non-gating (L17).

Checks before committing:

```bash
git diff --numstat -- application-infrastructure/buildspec.yml   # expect "14 4": 4 edited lines and 10 comment lines
git diff -U0 -- application-infrastructure/buildspec.yml | grep -E '^-[^-]'   # exactly the 4 old test and audit lines
python3 -c "import yaml; yaml.safe_load(open('application-infrastructure/buildspec.yml'))" && echo "yaml ok"
bash -c 'for p in a b; do false || exit 1; echo "not reached"; done'; echo "exit=$?"   # prints exit=1
```

Revive's step 0 looks for `NODE_ENV=test npm test || exit 1` in both loops (revive Requirement 9.3). The edited lines contain it exactly.

### 1.3 Probe and revert (Requirement 4)

**Probe file** `application-infrastructure/src/lambda/auth-function/tests/unit/gate-probe.test.js`:

```javascript
/**
 * Gate probe (0-0-8-prune-tests-and-ensure-automation, Requirement 4).
 *
 * Fails on purpose to show that a failing Lambda test stops the Build stage.
 * The next commit of this spec reverts it.
 */
describe('Build-loop gate probe', () => {
  it('fails on purpose', () => {
    expect('gate probe').toBe('a failing test that stops the Build stage');
  });
});
```

It uses the Jest globals that the auth-function ESLint config declares for `**/*.test.js`, so `npm run lint` passes. It is a `*.test.js` file because `*.jest.mjs` discovery lands in Phase 3 (L5).

**Revert.** `git revert --no-commit <probe-sha>`, check `git diff --cached --name-only` lists only the probe file (deleted), then commit with the message file `0-0-8-prune-tests-and-ensure-automation: phase 1, revert the gate probe`.

### 1.4 Phase 1 commits

| Commit | Paths staged | Message after the Spec prefix |
|--------|--------------|-------------------------------|
| Gate | `application-infrastructure/buildspec.yml`, `$LAMBDA/auth-function/tests/unit/handler-event-dispatch.test.js`, `$LAMBDA/read-function/tests/unit/lambda/cache-scenarios.test.js` | `phase 1, Build loops fail on test and production audit failures; fix the CodeBuild-only context bug; delete the cache timing test` |
| Probe | `$LAMBDA/auth-function/tests/unit/gate-probe.test.js` | `phase 1, gate probe that fails on purpose (reverted next)` |
| Revert | the probe file (deleted) | `phase 1, revert the gate probe` |
| Record | this spec directory: `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, `VERIFICATION.md` | `phase 1 verification record and spec documents` (pushed to `dev` only) |

The Gate commit is the only Phase 1 commit that touches `buildspec.yml` (Requirement 1.4). R4's Phase 1 check stops the run when a Sync would bring in any other change to it (OD4). No Phase 1 Fix commit touches it either: a green push 1 stops the run instead of fixing the gate (OD5, Requirement 4.8), and a Phase 1 failure that only a `buildspec.yml` change could fix stops the run the same way (Requirement 19.10, R8). The Record commit is pushed before any Phase 3 commit exists, because a later push of `dev` would carry every local commit (see Runbook R4 and Requirement 1.6).

### 1.5 Phase 1 runbook

Each step refers to the shared runbook below.

1. **Baseline before any edit.** Local gate (R2) on `dev` at the start commit; record per-package counts. Expected from PLAN.md Section 5.2: auth-function 45 suites, 559 tests; read-function 194 passed and 6 skipped of 200 suites, 2355 passed and 115 skipped.
2. **Gate commit.** Apply 1.1 and 1.2; run the checks in 1.2; run the local gate (R2) and record the Local baseline (read-function now 2354 passed, 115 skipped; Requirement 2.4). Scan (R1), commit.
3. **Probe commit.** Add the probe file. In a test shell in `auth-function`: `timeout 300s npm run lint` exits 0, and `NODE_ENV=test timeout 300s node ./node_modules/jest/bin/jest.js tests/unit/gate-probe.test.js` reports `Tests: 1 failed, 1 total`. Scan, commit.
4. **Push 1.** Idle check (R3), git procedure (R4). The commit check in R4 expects these commits on `origin/test..dev`: `205ce38` and `6714bc0` (the pin spec's records, verified in its own spec), the Gate commit, and the Probe commit, plus a Sync merge commit and the commits it brought in if `origin/dev` moved. None of the incoming commits may change `buildspec.yml` (R4 Phase 1 check, OD4). The pushed SHA is the Probe commit, or the Sync merge commit on top of it (Requirement 4.2).
5. **Push 1 result.** Find and poll the execution (R5), read the Build log (R6) with the Phase 1 patterns. Push 1 counts as proof only if all of these hold (Requirement 4.3):
   - `get-pipeline-execution` status `Failed`; `list-action-executions` shows the Build action `Failed` and no Deploy or PostDeploy action execution;
   - `batch-get-builds` shows `PRE_BUILD` `FAILED` and no `BUILD` phase with status `SUCCEEDED`;
   - the log has `Processing function: application-infrastructure/src/lambda/auth-function/`, its `> eslint . --max-warnings 0` line, `Test Suites: 1 failed, 45 passed, 46 total`, `Tests: 1 failed, 559 passed, 560 total` (or the Local baseline plus one), and `FAIL tests/unit/gate-probe.test.js` as the only Jest `FAIL` suite line;
   - the log has no `Processing function:` line for `cleanup-function` and no `Processing layer:` line.
   
   The loop processes `auth-function` first because the glob sorts alphabetically. A green result stops the run (step 5a). Any other result is handled by R8.

5a. **Push 1 green (OD5, Requirement 4.8).** If the Build action ends `Succeeded`, or `batch-get-builds` shows `PRE_BUILD` `SUCCEEDED`, with the probe in the pushed tree, the gate did not work. This is a stop condition, not a Fix push. The agent:
   - records in `VERIFICATION.md`, under "Push 1": the execution ID; the CodeBuild build UUID (only the part of the build ID after the `:`, because the project name is built from `.env` values); the execution, stage, and `PRE_BUILD` and `BUILD` statuses; and the masked log lines for `auth-function` (`Processing function:`, the lint line, `Test Suites:`, `Tests:`) and the next `Processing …` line if there is one. No `.env` value, and account IDs as `<account-id>`;
   - leaves that record uncommitted, pushes nothing more, and makes no stage-health request (R7 does not apply);
   - makes no Revert commit, reverts no commit, and does not edit `buildspec.yml`, so Requirement 1.4 still holds;
   - stops and reports to the owner (R9). The run does not count toward the cap and does not end Phase 1 (Requirement 1.5). The same applies to a Fix push that was expected red in the push 1 way.
6. **Revert commit and push 2.** Apply 1.3's revert, run the full local gate (auth-function matches the Local baseline), scan, commit, idle check, push (R4).
7. **Push 2 result.** Expected green (Requirement 4.5): status `Succeeded`; for each of the 8 Lambda packages its `Processing …` line, lint line, `Test Suites:` and `Tests:` lines equal to the Local baseline with no `failed`, and `found 0 vulnerabilities` from the production audit (all 8 have 0 production findings today). Then the stage-health request (R7).
8. **Record.** Write the Phase 1 record (R11), scan, commit, `git push origin dev` only (R4, dev-only path). Phase 1 ends at the first `Succeeded` run that contains the Gate commit and the Revert commit (Requirement 1.5); a green push 1 never reaches this step (step 5a).

## Gate between the phases (Requirements 1.6, 1.7)

Between the end of Phase 1 and the time revive is finished, this agent pushes only commits that change files under `.kiro/specs/`, to `dev` only (Requirement 1.6).

**Working in the revive window (OD2).** Revive pushes `dev` during this window. Local Phase 3 commits are allowed (Requirement 1.6), and the Sync in R4 merges revive's commits into `dev` later. Two limits keep that merge free of conflicts and keep revive's result the base for the rest:

1. Push the Phase 1 Record commit first. After the first Phase 3 commit exists on local `dev`, push nothing until revive is finished, because any `dev` push would carry it.
2. In the window, commit only Phase 3 work that changes no Revive file: C1 to C5 in 3.15. The rename's references in `SKILL.md` and `release-process.md` wait for C8.
3. Work that changes a Revive file, or that needs revive's suites to check it (the `postdeploy-scripts` lint fixes, which revive's suites exercise through `01` to `04`), waits until revive is finished: C6 to C8.
4. When revive is finished (check below), run the Sync (R4) on `dev`. It fast-forwards when `dev` has no local commits and otherwise makes the `--no-ff` merge commit. On a conflict, `git merge --abort` and stop. After a Sync that changed `dev`, re-run the full local gate (R2) before any further commit.
5. Then make C6 to C8 against revive's result, run the full local gate, and push (R4).

If revive is not finished when C5 is done, the agent stops with a report (Requirement 1.7). On resume, the check runs again before C6.

Each agent works in its own clone of the repository. Two agents sharing one working tree would mix their uncommitted changes and commits.

Before the first commit that changes a Revive file (C6) and again before the Phase 3 push, in an AWS shell (R0):

```bash
git fetch origin
# 1. Revive's record is on origin/dev
git cat-file -e origin/dev:.kiro/specs/0-0-8-revive-postdeploy-tests/VERIFICATION.md && echo "revive record: present"
# 2. Revive's last commit on origin/test, and the newest execution that contains it
LAST=$(git log -1 --format=%H --grep='^0-0-8-revive-postdeploy-tests:' origin/test)
awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 20 \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text |
while read -r id status rev; do
  if git merge-base --is-ancestor "$LAST" "$rev" 2>/dev/null; then echo "$id $status"; break; fi
done
```

`list-pipeline-executions` returns newest first, so the first execution whose revision contains `LAST` is the newest one. Revive is finished when the record is present and that status is `Succeeded`. Otherwise commit C1 to C5 on `dev` if they are not yet committed, push nothing, and stop with a report (Requirement 1.7).

When revive is finished and the Sync is done, Phase 3 also records what revive delivered on `origin/test` against Requirement 11.1: `tests/postdeploy/package.json` (type, pins, `test` script), `jest.config.js`, the PostDeploy block, the name of revive's buildspec suite, and the cross-guard. Phase 3 works against what is there.

## Phase 3 (Requirements 5 to 17 and 22)

### 3.1 Prune dead and duplicate files (Requirement 5)

| Path (under `$LAMBDA` unless absolute) | Action | Evidence recorded |
|------|--------|-------------------|
| `application-infrastructure/tests/unit/models/s3-templates-or-condition.test.js` and the then-empty `application-infrastructure/tests/unit/` | `git rm` | Older copy of `read-function/tests/unit/models/s3-templates-or-condition.test.js`: same 5 test titles (`grep -E "^\s*(it|test)\(" both files`, compared); outside every package, so nothing installs its dependencies |
| `read-function/tests/unit/utils/tool-catalog-revisions.test.jest.mjs` | `git rm`, in the same commit as or before the `testMatch` change (3.3) | Calls `hasRegistryEntry`, which `config/tool-metadata.js` does not export; all 15 tests fail when run directly; the `.test.js` twin covers Requirements 13.1 to 13.4 with 18 passing tests |
| `read-function/tests/fix-service-mocks.js`, `read-function/tests/integration/fix-integration-tests.js` | `git rm` | One-off rewrite scripts (`fs.writeFileSync` on test files); `git grep -n "fix-service-mocks\|fix-integration-tests"` finds no reference |
| `read-function/tests/performance/lambda-performance.test.js` | `git rm` | `describe.skip` and in `testPathIgnorePatterns`, so it never ran; timing assertions; deployed performance is observed in CloudWatch |
| `testPathIgnorePatterns` in the 7 configs that list `'/tests/performance/'` | Becomes `['/node_modules/']` | Matches nothing after the deletion |
| `read-function/tests/index.test.js:4-7` (`:3` is the `Testing Against Node version` log line and stays) | Delete the `if (tools.nodeVerMajor < 22) { … process.exit(0); }` block | Exiting from a test file makes Jest report a suite error; the suite's own test asserts Node ≥ 22 |
| `read-function/tests/unit/models/s3-templates-dao.test.js:251,397,423` | `it.skip(` becomes `it(` | Suite passes 23 of 23 |

### 3.2 Coverage map for the six skipped suites (Requirement 6)

The suites and their test counts: `multi-source-integration` 14, `caching-integration` 13, `s3-integration` 24, `github-integration` 15, `rate-limiting-integration` 20, `unit/lambda/rate-limiting` 26. With the three `it.skip` tests that is the 115 skipped tests in today's count.

**Method**, for each suite, in a test shell in `read-function`:

1. Make a temporary un-skipped copy next to the original, so relative `require` paths still resolve, and run it alone with JSON output outside the repository:
   ```bash
   OUT=$(mktemp -d)
   f=tests/integration/s3-integration.test.js
   probe="${f%.test.js}.unskip-probe.test.js"
   sed '0,/describe\.skip(/s//describe(/' "$f" > "$probe"
   NODE_ENV=test timeout 300s node ./node_modules/jest/bin/jest.js "$probe" --json --outputFile "$OUT/s3.json" >/dev/null 2>&1
   rm -f "$probe"
   node -e 'const r=require(process.argv[1]);for(const t of r.testResults.flatMap(s=>s.assertionResults))console.log(t.status+"\t"+t.fullName)' "$OUT/s3.json"
   ```
   `rate-limiting.test.js` crashes on load (`limitPerWindow` of undefined); record "suite error" for each of its tests. Delete `$OUT` at the end. `git status --short` must show no probe file.
2. For each test, decide the disposition in this order:
   - **handed off**: the five tests in `s3-integration.test.js` `describe('15.6.1 Test S3 bucket access checking (atlantis-mcp:Allow tag)')` (`:21-99`) and the `atlantis-mcp:IndexPriority` tag tests (`s3-integration` 15.6.2, `multi-source-integration` 15.2.5 "should discover namespaces from IndexPriority tag in each bucket") go to `0-0-8-check-bucket-access-tag` (OD6). The `IndexPriority` cases are listed in a short factual note in that spec's `ISSUE.md` (the one edit outside this spec's directory, staged by explicit path); the `Allow` cases are already named in that `ISSUE.md` and are recorded in the Coverage map. A rate-limit test goes to `0-0-8-rate-limit-record-shared-across-tiers` when that spec's `ISSUE.md` or `PLAN.md` (read only) says the behavior it asserts will change. The record names the spec and the asserted behavior.
   - **covered**: an active test that **runs the real code** asserts the same behavior. Search the files that run the real DAO or limiter: `unit/models/s3-templates-dao`, `s3-templates-or-condition`, `s3-templates-nested`, `s3-starters-dao`, `s3-common`, `github-api-dao`, `integration/s3-modules-nested`, `unit/utils/rate-limiter` and its property tests, `property/tier-rate-limiting`, `unit/utils/client-address`, `unit/utils/settings-property`, `unit/lambda/read-handler` and `cache-scenarios`. Name the covering file and full test title. **Do not count** `unit/lambda/namespace-discovery`, `multi-bucket-handling`, and `brown-out-support`: the first has only `expect(true).toBe(true)` tests, and the other two mock `models/s3-templates` and `models/github-api` and assert the mock's own return value (found while running task 8.4, OD6). `multi-github-org-handling` is not counted either unless it was read and found to run the DAO. `cache-scenarios` asserts the arguments `services/templates` passes to `CacheableDataAccess.getData`, not caching behavior.
   - **new real test**: no active test runs the real code, and the behavior exists in the code. Write an active `*.test.js` test (the Lambda packages discover only that pattern until task 9) that runs the real module and mocks only at the boundary: `global.fetch` and `Config.settings()` for `models/github-api.js`, the `AWS.s3.client` of `@63klabs/cache-data` for the S3 DAOs, `AWS.dynamo`, the salt, and `Date.now` for `utils/rate-limiter.js`. Never mock the code under test and never mock the DAO's own return value. Check each new test by temporarily breaking the behavior it asserts (remove the header, swallow the bucket error, and so on), seeing it fail, and restoring the code with `git status --short` showing no diff there. Record each check.
   - **moved**: no active test covers it, it passed un-skipped, and it asserts real behavior (not a literal defined in the test). Copy it into the counterpart `*.test.js` file, adapted to that file's existing mocks and setup, and run that file. It must pass there.
   - **dropped**: it asserts only a literal defined in the test, a retired API, a behavior the code does not have, or the behavior of a dependency (`@63klabs/cache-data`); it contradicts behavior an active test asserts; or it measures wall-clock time. Record the reason and the covering test for the current behavior, if there is one. A test that passed un-skipped but asserts only a test-local literal is dropped, not moved.
   A failing test whose behavior does not exist and concerns bucket-tag access control is handed off. A failing test with no real-code coverage that fits none of the above is recorded as "uncovered, fails"; the agent does not delete that suite and stops with a report for the owner, with options.
3. Write the map in `VERIFICATION.md` before any of the six files is deleted, then `git rm` them (no owner review, Requirement 6.7). The map also lists the Phase 1 timing test as dropped (Requirement 6.5), and the summary counts per disposition.

Map format:

```markdown
| Suite | Test (full title) | Un-skipped | Disposition | Evidence |
|-------|-------------------|------------|-------------|----------|
| s3-integration | 15.6.1 … should … | passed | handed off | 0-0-8-check-bucket-access-tag: `atlantis-mcp:Allow` tag check |
| caching-integration | … | failed | dropped | tests only `@63klabs/cache-data`; no code of this repository runs |
| github-integration | … | failed | new real test | `tests/unit/models/github-api-auth-header.test.js` "…" |
| s3-integration | … | failed | covered | `tests/unit/models/s3-templates-or-condition.test.js` "…" |
```

### 3.3 Lambda packages discover `*.jest.mjs` (Requirement 7)

In each of the 8 `jest.config.js` files:

```javascript
  testMatch: ['**/tests/**/*.test.js', '**/tests/**/*.jest.mjs'],
  testPathIgnorePatterns: ['/node_modules/'],
```

In each `package.json`, edited with `str_replace` so formatting and key order stay:

```json
"test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js"
```

and in `s3-vectors-provisioner` and the three layers:

```json
"test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js --passWithNoTests"
```

The ESLint configs already cover `**/*.jest.mjs`. `doc-ai-common/smoke/doc-ai-smoke.jest.js` is outside `tests/` and is a `.jest.js` file, so it stays undiscovered.

Checks: per-package counts equal the count before the change, adjusted for 3.1, 3.2 (deleted, un-skipped, new, and moved tests), with 0 failed (Requirement 7.4). A discovery probe proves the new pattern: create `$LAMBDA/layers/tier-common/tests/unit/esm-discovery-probe.jest.mjs` with one passing test that imports `describe`, `it`, `expect` from `@jest/globals` (installed there as a dependency of `jest`), run the package, confirm one more suite, then delete the file and confirm `git status` shows nothing for it. Record the result.

### 3.4 Rename `tests/kiro-skills` to `tests/repo-checks` (Requirement 8)

```bash
git mv application-infrastructure/tests/kiro-skills application-infrastructure/tests/repo-checks
```

`package.json` after the edit (the `node_modules` directory moves with the working tree and is reinstalled):

```json
{
  "name": "repo-checks",
  "version": "0.0.1",
  "private": true,
  "description": "Repository checks: skill format conformance and the pipeline guard test",
  "scripts": {
    "test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js",
    "lint": "eslint . --max-warnings 0"
  },
  "devDependencies": {
    "@jest/globals": "30.5.2",
    "eslint": "10.14.0",
    "fast-check": "3.23.2",
    "jest": "30.5.2",
    "js-yaml": "4.3.2"
  },
  "overrides": {
    "minimatch": "^11.0.12"
  }
}
```

`jest` and `@jest/globals` take the version `tests/postdeploy-verify` pins at implementation, and `eslint` the version the Lambda lockfiles resolve then (Requirement 10.4). Regenerate the lockfile once with `npm install --include=dev`, then confirm `npm ci --include=dev --ignore-scripts` works and that `package-lock.json` names the package `repo-checks` at `:2` and `:8`.

`jest.config.js` (stays CommonJS; the package has no `type` field):

```javascript
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/*.test.js', '**/*.jest.mjs'],
  testPathIgnorePatterns: ['/node_modules/'],
  rootDir: '.'
};
```

References updated (Requirement 8.4):

| File | Edit |
|------|------|
| `.kiro/skills/prepare-release/SKILL.md:36` | `application-infrastructure/tests/kiro-skills` becomes `application-infrastructure/tests/repo-checks` |
| `docs/developer/release-process.md:43` | `tests/kiro-skills` becomes `tests/repo-checks`; the list also names `tests/postdeploy` if revive did not add it |
| `docs/developer/release-process.md:144` (as revive left it) | `tests/kiro-skills` becomes `tests/repo-checks` |
| `skill-format-conformance.property.test.js:33` | Header comment names `application-infrastructure/tests/repo-checks/` |

`SKILLS_ROOT` (`:53`) resolves `../../../.kiro/skills` from the file, which the rename does not change. C3 makes the move, the pins, the lockfile, and the header comment; the `SKILL.md` and `release-process.md` rows are Revive files and go into C8 (3.15). Check in C3: the skill-format test reports 4 passed. Check in C8: `git grep -n "tests/kiro-skills" -- . ':!.kiro/specs'` matches only released `CHANGELOG.md` sections.

### 3.5 Build entries (Requirements 9 and 12)

**Python unit tests**, inserted before the comment block at `buildspec.yml:57` that introduces `write_release_version.py`:

```yaml
      # 0-0-8-prune-tests-and-ensure-automation
      # Release-script unit tests (stdlib unittest, no install). A failure stops the build here,
      # before any SSM parameter is written. test_detect_release_transition.py needs git on PATH.
      - PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'
```

**Repo checks**, inserted directly after the Python entry, before the comment block that introduces `write_release_version.py` (OD3):

```yaml
      # 0-0-8-prune-tests-and-ensure-automation
      # Repository checks: skill format conformance and the pipeline guard test. Each list item
      # fails the build on its own; the guard test reads both buildspecs and dependabot.yml.
      # Runs before the Lambda loops, which delete each package's tests/ directory, so the
      # guard test scans the full source.
      - echo "--- Testing Repository Checks ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/repo-checks"
      # >! Install scripts are disabled: dev tools here run with the Build role's credentials.
      - npm ci --include=dev --ignore-scripts
      - npm run lint
      - NODE_ENV=test npm test
      # >! All-scope audit: gate on critical, warn on high. --include=dev is required because
      # >! NODE_ENV=production makes npm audit skip dev dependencies.
      - npm audit --include=dev --audit-level=critical
      - npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
      # Keep this package's node_modules out of the Build artifact (application-infrastructure/**/*)
      - rm -rf node_modules
      - cd "$CODEBUILD_SRC_DIR"
```

**Lambda loops, all-scope audits** (Requirement 12.3). In the Function loop, directly after `NODE_ENV=test npm test || exit 1` and before the `rm -rf` comment:

```yaml
          # 0-0-8-prune-tests-and-ensure-automation
          # >! All-scope audit while dev dependencies are still installed: they run with the Build
          # >! role's credentials. Gate on critical, warn on high. --include=dev is required because
          # >! NODE_ENV=production makes npm audit skip dev dependencies.
          npm audit --include=dev --audit-level=critical || exit 1
          npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
```

The Layer loop gets the same lines at its indentation, in the same position.

**Placement.** The order in `pre_build` is: `ls -l -a`, the Python entry, the repo-checks entry, `write_release_version.py`, the Function loop, the Layer loop, then `cd "$CODEBUILD_SRC_DIR/application-infrastructure"` and the SSM calls. The repo-checks entry ends with `cd "$CODEBUILD_SRC_DIR"`, which is where `write_release_version.py` expects to run. In Build, the Guard test therefore sees every Lambda package's `tests/` directory and runs every rule on the full source, as in the local gate and in `prepare-release` (Requirement 15.1). The `rm -rf node_modules` item still keeps the package's dependencies out of the artifact.

### 3.6 ESLint outside the Lambda packages (Requirement 10)

All four configs reuse the Lambda Group A rule set from `read-function/eslint.config.js` (rules block, `.mjs` and `.cjs` blocks, and the test block with Jest globals and `no-console: 'off'`). Below, `LAMBDA_RULES` stands for that rules object, copied as a literal into each file; the configs import nothing, so each package needs only `eslint`.

**`src/static/eslint.config.js`** (ESM; the package has `"type": "module"`):

```javascript
// Flat ESLint config for the static site (src/static). Same rules as the Lambda packages,
// with browser globals for served code. 'no-var' is off for public/js/**: those files are
// ES5 browser scripts served as written, and rewriting them would change served code and
// need an assetVersion bump in settings.json. Inline <script> blocks in the HTML pages are
// not linted (ESLint needs an HTML plugin, which this project does not add).
export default [
  { files: ['**/*.js', '**/*.mjs'], languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { /* Node globals as in the Lambda config */ } }, rules: { /* LAMBDA_RULES */ } },
  {
    files: ['public/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly', localStorage: 'readonly', sessionStorage: 'readonly', fetch: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', console: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly' }
    }
  },
  { files: ['public/js/**/*.js'], rules: { 'no-var': 'off' } },
  { files: ['tests/**/*.mjs', 'jest.setup.js'], languageOptions: { globals: { /* Jest globals */ } }, rules: { 'no-console': 'off' } }
];
```

Then fix the remaining findings in `tests/` without changing any assertion, including the unused `basename` in `tests/helpers/load-page.mjs:17` (`import { resolve, dirname, join } from 'path';`). `public/js/password-validator.js` must show no diff. `package.json` `lint` becomes `eslint . --max-warnings 0`; `eslint` stays at its caret range here, held by the lockfile (L22).

**`tests/postdeploy-verify/eslint.config.js`** (ESM):

```javascript
// Flat ESLint config for the post-deploy verifier package and application-infrastructure/
// postdeploy-scripts/*.js. Run by this package's `lint` script from application-infrastructure/
// with --config, because ESLint 10 does not lint files outside the directory it runs in.
export default [
  { files: ['**/*.js', '**/*.mjs'], languageOptions: { /* as Lambda */ }, rules: { /* LAMBDA_RULES */ } },
  { files: ['**/*.mjs'], languageOptions: { sourceType: 'module' } },
  {
    // The post-deploy scripts are CommonJS CLI programs. Their console output is the
    // CodeBuild log that operators read, so console is allowed. Review new console calls
    // for secrets. // >!
    files: ['**/postdeploy-scripts/*.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { 'no-console': 'off' }
  },
  { files: ['**/*.jest.mjs', '**/helpers/**/*.mjs'], languageOptions: { globals: { /* Jest globals */ } }, rules: { 'no-console': 'off' } }
];
```

`package.json` gains `"eslint": "10.14.0"` (exact) and:

```json
"lint": "cd ../.. && eslint --config tests/postdeploy-verify/eslint.config.js --max-warnings 0 tests/postdeploy-verify postdeploy-scripts"
```

npm puts the package's `node_modules/.bin` on `PATH` before the `cd`, so the pinned ESLint runs. Checks from `application-infrastructure`:

```bash
cd application-infrastructure/tests/postdeploy-verify && timeout 300s npm run lint; echo "exit=$?"
cd application-infrastructure && ./tests/postdeploy-verify/node_modules/.bin/eslint --config tests/postdeploy-verify/eslint.config.js \
  -f json tests/postdeploy-verify postdeploy-scripts |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);for(const f of r)if(f.filePath.includes("/postdeploy-scripts/"))console.log(f.filePath.split("/").pop(),"errors",f.errorCount,"warnings",f.warningCount,(f.messages.find(m=>/ignored/.test(m.message))?"IGNORED":""))})'
```

The second command must list all five `postdeploy-scripts/*.js` files (`apply-settings.js`, `docs-nav-helpers.js`, `resolve-and-render-spec.js`, `settings-loader.js`, `verify-deployment.js`) with 0 errors, 0 warnings, and no `IGNORED` (Requirement 10.3). Fixes in `postdeploy-scripts` keep every output and published file the same: after fixing, the verifier's tests (which cover `resolve-and-render-spec.js`) and revive's suites (which run `01` to `04` with stubs) must pass unchanged. PLAN.md's trial found 86 findings in the verifier package (85 auto-fixable, 76 of them `brace-style`) and 36 in `postdeploy-scripts` (`no-console` 12, which this config turns off; `no-unused-vars` 13, fixed by hand). `--fix` runs through the same `cd ../.. && eslint --config …` form.

**`tests/postdeploy/eslint.config.js`** (ESM, as revive delivers the package) and **`tests/repo-checks/eslint.config.js`** (`module.exports`): the Lambda Group A config text, with the test block's `files` extended to `['**/*.test.js', '**/*.jest.mjs', '**/helpers/**/*.mjs', '**/unit/**/*.mjs', '**/property/**/*.mjs']` so revive's run helper and suites get the Jest globals. Each `package.json` gains `"eslint": "10.14.0"` and `"lint": "eslint . --max-warnings 0"`. Fixes in revive's files change no assertion (Requirement 10.6); the check is the assertion-keyword diff from the lint spec:

```bash
git diff -U0 -- application-infrastructure/tests/postdeploy | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' |
  grep -E '\b(expect|describe|it|test|beforeEach|afterEach|beforeAll|afterAll|fc\.assert|fc\.property)\(' || echo "none"
```

Every printed line must be a whitespace or binding change that keeps the call.

Lockfiles: `npm install --include=dev` once per changed package, then `npm ci --include=dev --ignore-scripts` from then on (Requirement 10.7).

### 3.7 PostDeploy `pre_build` blocks and the buildspec tests (Requirement 11)

**Static block** (`buildspec-postdeploy.yml:48-60`) becomes:

```yaml
      # 0-0-8-prune-tests-and-ensure-automation: lockfile install without install scripts, lint, all-scope audit
      - echo "--- Building and Testing Static Site ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/src/static"
      # >! Install dev dependencies from the lockfile with install scripts disabled: dev tools run with
      # >! the PostDeploy role's credentials. NODE_ENV=production requires --include=dev.
      - npm ci --include=dev --ignore-scripts
      - npm run lint
      # Run tests under the test environment
      - NODE_ENV=test npm test
      # (existing two >! comment lines)
      - npm audit fix --force --omit=dev
      # (existing two >! comment lines)
      - npm audit --omit=dev --audit-level=high
      # >! All-scope audit: gate on critical, warn on high. --include=dev is required because
      # >! NODE_ENV=production makes npm audit skip dev dependencies.
      - npm audit --include=dev --audit-level=critical
      - npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
      - cd "$CODEBUILD_SRC_DIR"
```

**Verifier block** (`:64-68`) becomes:

```yaml
      # 0-0-8-prune-tests-and-ensure-automation: install scripts off, lint (this package and postdeploy-scripts), all-scope audit
      - echo "--- Testing Post-Deploy Verifier ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy-verify"
      # >! Install scripts are disabled: dev tools run with the PostDeploy role's credentials.
      - npm ci --include=dev --ignore-scripts
      - npm run lint
      - NODE_ENV=test npm test
      # >! All-scope audit, as in the static site block.
      - npm audit --include=dev --audit-level=critical
      - npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
      - cd "$CODEBUILD_SRC_DIR"
```

**Revive's block** (last in `pre_build`) becomes, with revive's `echo` and `cd` lines unchanged:

```yaml
      # 0-0-8-prune-tests-and-ensure-automation: install scripts off, lint, all-scope audit (block owned by 0-0-8-revive-postdeploy-tests)
      - echo "--- Testing Post-Deploy Scripts ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"
      # >! Install scripts are disabled: dev tools run with the PostDeploy role's credentials.
      - npm ci --include=dev --ignore-scripts
      - npm run lint
      - NODE_ENV=test npm test
      # >! All-scope audit, as in the static site block.
      - npm audit --include=dev --audit-level=critical
      - npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"
      - cd "$CODEBUILD_SRC_DIR"
```

The block order, the `build` phase, and the last `pre_build` command stay as they are (Requirements 11.5, 11.9).

**`tests/postdeploy-verify/buildspec-and-wrapper-tests.jest.mjs`**, in the same commit. Add constants and one helper inside the `post-deploy buildspec` describe:

```javascript
const STATIC_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/src/static"';
const VERIFIER_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy-verify"';
const ROOT_CD = 'cd "$CODEBUILD_SRC_DIR"';
const INSTALL = 'npm ci --include=dev --ignore-scripts';

/**
 * Index of the first install command (npm ci or npm install) after a block's cd line,
 * before the block's closing cd. Returns -1 when the block has none.
 *
 * @param {string[]} commands - pre_build commands in order
 * @param {number} cdIndex - Index of the block's cd line
 * @returns {number} Index of the install command, or -1
 */
function installAfter(commands, cdIndex) { /* scan forward from cdIndex + 1 until ROOT_CD */ }
```

Replace the two tests at `:81` and `:97`:

| Test | Assertions |
|------|------------|
| "installs the static site and the Verifier with npm ci --ignore-scripts, each after its own cd" | `STATIC_CD` and `VERIFIER_CD` exist (exact strings); `commands[installAfter(staticCd)] === INSTALL`; `commands[installAfter(verifierCd)] === INSTALL`; the static block's `npm audit --omit=dev` comes before `VERIFIER_CD` |
| "lints, then tests the Verifier after its install, and returns to the repository root" | `commands[verifierInstall + 1] === 'npm run lint'`; `commands[verifierInstall + 2] === 'NODE_ENV=test npm test'`; the last `pre_build` command is `ROOT_CD` (kept from `:103`); the first `NODE_ENV=test npm test` after `STATIC_CD` comes before the verifier's (kept from `:106-108`) |

Update revive's cross-guard in the same file to the sequence of Requirement 11.4: starting at the exact `cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"` line, the next commands are `INSTALL`, `npm run lint`, `NODE_ENV=test npm test`, the critical audit line, the high audit line, and `ROOT_CD`; the block comes after the verifier's tests and is the last block in `pre_build`. Update revive's buildspec suite in `tests/postdeploy` (named as revive delivered it) to the same sequence, keeping its other tests. Add this spec's Requirement 11.7 and 11.8 to each file's `Validates:` line. Check: delete the revive block from a working copy of the buildspec and confirm both guards and the Guard test fail, then `git restore` the file.

### 3.8 `npm audit` per scope (Requirement 12)

| Package | Production scope | All scopes, gate | All scopes, warn |
|---------|------------------|------------------|------------------|
| 8 Lambda packages (Build loops) | `npm audit --omit=dev --audit-level=high \|\| exit 1` after `npm audit fix --force --omit=dev` (Phase 1) | `npm audit --include=dev --audit-level=critical \|\| exit 1` after the tests | `npm audit --include=dev --audit-level=high \|\| echo "WARN: …"` |
| `tests/repo-checks` (Build list items) | none (no production dependencies) | `npm audit --include=dev --audit-level=critical` | `npm audit --include=dev --audit-level=high \|\| echo "WARN: …"` |
| `src/static` (PostDeploy list items) | `npm audit --omit=dev --audit-level=high` (unchanged) | as repo-checks | as repo-checks |
| `tests/postdeploy-verify`, `tests/postdeploy` (PostDeploy list items) | none | as repo-checks | as repo-checks |

No `npm audit fix` for dev scope (Requirement 12.5). Before the Phase 3 push, in a test shell, each of the 12 packages must report 0 critical:

```bash
for p in $LAMBDA_PKGS; do (cd "application-infrastructure/src/lambda/$p" && timeout 120s npm audit --include=dev --audit-level=critical >/dev/null 2>&1; echo "$p critical-gate=$?"); done
for p in $OTHER_PKGS; do (cd "application-infrastructure/$p" && timeout 120s npm audit --include=dev --audit-level=critical >/dev/null 2>&1; echo "$p critical-gate=$?"); done
```

Any non-zero result stops the run with the advisory reported (Requirement 12.6).

### 3.9 Dependabot (Requirement 13)

The whole new `.github/dependabot.yml`:

```yaml
# Dependabot version updates for this repository.
# GitHub reads this file from the default branch (main) only.
# Options: https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference
# Every directory with a package.json must be listed below; the guard test in
# application-infrastructure/tests/repo-checks fails when one is missing.

version: 2
updates:

  # SHA-pinned actions in .github/workflows/
  - package-ecosystem: "github-actions"
    directory: "/"
    schedule:
      interval: "weekly"

  # One npm block for all 12 package directories. group-by: dependency-name opens one
  # pull request per dependency across the listed directories (version updates only).
  - package-ecosystem: "npm"
    directories:
      - "/application-infrastructure/src/lambda/auth-function"
      - "/application-infrastructure/src/lambda/cleanup-function"
      - "/application-infrastructure/src/lambda/doc-indexer"
      - "/application-infrastructure/src/lambda/read-function"
      - "/application-infrastructure/src/lambda/s3-vectors-provisioner"
      - "/application-infrastructure/src/lambda/layers/doc-ai-common"
      - "/application-infrastructure/src/lambda/layers/search-common"
      - "/application-infrastructure/src/lambda/layers/tier-common"
      - "/application-infrastructure/src/static"
      - "/application-infrastructure/tests/postdeploy"
      - "/application-infrastructure/tests/postdeploy-verify"
      - "/application-infrastructure/tests/repo-checks"
    schedule:
      interval: "weekly"
    groups:
      npm-by-dependency:
        group-by: dependency-name
```

No `pip` block (Requirement 13.3). The `group-by` form follows GitHub's options reference and its monorepo example (a group with only `group-by: dependency-name`; all listed directories in one ecosystem; version updates only; separate pull requests when version constraints conflict).

### 3.10 Release-time CDN check in `prepare-release` (Requirement 14)

Add a paragraph at the end of step 2 of `.kiro/skills/prepare-release/SKILL.md`, so the step numbers and the step 4 allow-list stay as they are:

````markdown
   Then check the two pinned CDN scripts. This check only reports; it never edits a file. Read the pinned versions from the repository, not from this skill:

   ```bash
   REDOC_PINNED=$(sed -n "s/^const REDOC_VERSION = '\([0-9.]*\)';$/\1/p" application-infrastructure/postdeploy-scripts/resolve-and-render-spec.js)
   COGNITO_PINNED=$(grep -rhoE 'amazon-cognito-identity-js@[0-9]+\.[0-9]+\.[0-9]+' application-infrastructure/src/static/public | sed 's/.*@//' | sort -u)
   timeout 60s npm view redoc version
   timeout 60s npm view amazon-cognito-identity-js dist-tags --json
   timeout 60s gh api -X GET /advisories -f ecosystem=npm -f affects="redoc@${REDOC_PINNED}" --jq '.[] | [.ghsa_id, .severity, .summary] | @tsv'
   timeout 60s gh api -X GET /advisories -f ecosystem=npm -f affects="amazon-cognito-identity-js@${COGNITO_PINNED}" --jq '.[] | [.ghsa_id, .severity, .summary] | @tsv'
   ```

   Report each pinned version, the newest release in the same major and overall, and any advisory. If `COGNITO_PINNED` holds more than one version, report that the pages disagree. A bump is not part of the prepare pass: it goes into the next verify pass, following [api-reference-page.md](../../../docs/developer/api-reference-page.md) for Redoc and [static-site-cdn-scripts.md](../../../docs/developer/static-site-cdn-scripts.md) for the Cognito SDK.
````

Step 6 (hand off) adds "the CDN check report" to the summary. The frontmatter does not change, so the skill-format test passes as before (Requirement 14.4). `gh api` here is a read-only GET of the public advisory database.

### 3.11 Guard test (Requirement 15)

**Files.** `application-infrastructure/tests/repo-checks/pipeline-guard.jest.mjs` (the suite) and `application-infrastructure/tests/repo-checks/helpers/pipeline-guard-rules.mjs` (pure rule functions; not test-named, so Jest does not collect it). Header of the suite:

```javascript
/**
 * Pipeline guard: every package, test file, and gating line stays in a pipeline stage.
 *
 * Validates: 0-0-8-prune-tests-and-ensure-automation Requirements 15.1 to 15.11
 *
 * Reads files only: both buildspecs, .github/dependabot.yml, and each package's package.json
 * and jest.config.js (as text). No child process, no network, no test runner. In the Build
 * stage it runs before the Lambda loops, so it scans the full source there too, as in the
 * local gate and prepare-release. See docs/developer/testing.md.
 */
```

**Inputs.** `REPO_ROOT = resolve(import.meta.dirname, '../../..')`. A recursive walk with `readdirSync(dir, { withFileTypes: true })` from `REPO_ROOT`, skipping `node_modules`, `.git`, and every dot-directory except `.github` and `.kiro`. YAML is parsed with the pinned `js-yaml` (`import { load } from 'js-yaml'`). A package is a directory with a `package.json`. Jest settings are read from `jest.config.js` as text: the `testMatch` and `testPathIgnorePatterns` array literals are extracted by bracket depth and their quoted strings collected; a config whose arrays are not literals fails rule G3 with "keep testMatch a literal array". A missing `testPathIgnorePatterns` means Jest's default `['/node_modules/']`.

**Rules.** Each rule is a function in the helper that takes parsed inputs and returns failure lines of the form `<path relative to the repository root>: <rule id> <rule text> (see docs/developer/testing.md)`. The suite collects them and asserts `expect(failures).toEqual([])`, so one run lists every problem.

| Rule | Requirement | Check |
|------|-------------|-------|
| G1 Dependabot coverage | 15.2 | The set of package directories (as `/application-infrastructure/...`) equals the `directories` list of the single `npm` block; each listed directory has a `package.json` |
| G2 Placement | 15.3 | Each package is matched by exactly one placement: a directory directly under `src/lambda/` (not `layers`) when the Function loop entry contains `for func_dir in application-infrastructure/src/lambda/*/; do` and the `layers` skip; a directory under `src/lambda/layers/` when the Layer loop entry contains `application-infrastructure/src/lambda/layers/*/`; `tests/repo-checks` when `buildspec.yml` `pre_build` has the exact line `cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/repo-checks"`; `src/static`, `tests/postdeploy-verify`, `tests/postdeploy` when `buildspec-postdeploy.yml` `pre_build` has their exact `cd` lines in that order. In `buildspec.yml` `pre_build`, the `python3 -m unittest discover -s application-infrastructure/build-scripts` item comes first among these, then the repo-checks `cd` line, then `write_release_version.py`, then the Function loop entry (OD3). An exact-string comparison means `tests/postdeploy` never matches `postdeploy-verify` (L19) |
| G3 Test files discovered | 15.4 | Every file named `*.test.js`, `*.test.mjs`, `*.jest.mjs`, or `*.jest.js` is inside a package, matches one of its `testMatch` globs (path relative to the package), and matches none of its `testPathIgnorePatterns` regular expressions (applied to the path with a leading `/`), or is in `MANUAL_TESTS`. Globs are converted to regular expressions for `**/`, `*`, and `.` only; any other glob syntax fails with "unsupported testMatch syntax" |
| G4 Lambda and repo-checks conventions | 15.5 | Each Lambda package and `tests/repo-checks` has both a `*.test.js` and a `*.jest.mjs` `testMatch` entry, and its `test` script contains `--experimental-vm-modules` |
| G5 Gating suffixes | 15.6 | In every command entry that contains a newline, each non-comment line matching `^NODE_ENV=test npm test\b`, `^npm run lint\b`, `^npm audit --omit=dev --audit-level=high\b`, `^npm audit --include=dev --audit-level=critical\b`, or `\bunittest\b` ends with `\|\| exit 1`. In every entry of both buildspecs, an `npm audit` line (other than `npm audit fix`) that contains `\|\|` is either one of those with `\|\| exit 1` or the all-scope high line ending in `\|\| echo "WARN`; every `npm audit` line without `--omit=dev` contains `--include=dev`; and a single-line gating command has no `\|\|` at all |
| G6 No skipped tests | 15.7 | No `.js`, `.mjs`, or `.cjs` file outside `MANUAL_TESTS` matches `SKIP_CALL` |
| G7 Python manifests | 15.8 | Every `requirements*.txt` found by the walk has a `pip` block whose `directory` or `directories` covers its directory |
| G8 Install flags | 15.9 | For `src/static`, `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks`, the first `npm ci` or `npm install` after the package's exact `cd` line, before the next `cd "$CODEBUILD_SRC_DIR"`, is `npm ci --include=dev --ignore-scripts` |
| G9 Allowlist entries | 15.4 | Each `MANUAL_TESTS` entry exists on disk and has a non-empty `command` and `trigger`; the list has exactly one entry |

```javascript
// >! The skip pattern is assembled from parts so that this file and its fixtures never
// >! contain a skip call themselves. Token boundary: not preceded by a word character, $, or .
const SKIP_CALL = new RegExp(String.raw`(?<![\w$.])(?:(?:describe|it|test)\.skip|x(?:it|describe))\s*\(`);

/** Tests that no pipeline stage runs, each with its command and trigger (Requirement 15.4). */
const MANUAL_TESTS = [
  {
    path: 'application-infrastructure/src/lambda/layers/doc-ai-common/smoke/doc-ai-smoke.jest.js',
    command: 'From the layer directory, with the operator variables in DEPLOYMENT.md set: DOC_AI_SMOKE_TEST=1 npx jest --runInBand --testMatch "**/smoke/**/*.jest.js"',
    trigger: 'After a change to doc-ai-common embedding or vector-store code, or to its @aws-sdk/client-s3vectors version. Run by the owner against a deployed test stack.'
  }
];
```

**Fixtures (Requirement 15.10).** A `describe('rule fixtures')` block runs each rule on small inline inputs and expects at least one failure line naming the rule id and `docs/developer/testing.md`:

| Rule | Failing fixture |
|------|-----------------|
| G1 | Package list with one directory the Dependabot list lacks; Dependabot list with a directory that has no `package.json` |
| G2 | PostDeploy commands with the `tests/postdeploy` and `tests/postdeploy-verify` blocks swapped; a `cd` line with a trailing slash; Build commands with the repo-checks entry after the Layer loop |
| G3 | A `tests/unit/x.jest.mjs` file in a package whose `testMatch` is only `**/tests/**/*.test.js`; a test file outside every package |
| G4 | A Lambda `test` script without `--experimental-vm-modules` |
| G5 | A loop entry with `NODE_ENV=test npm test` and no suffix; `npm audit --include=dev --audit-level=critical \|\| true`; an all-scope audit line without `--include=dev` |
| G6 | A file text built as `['it', 'skip'].join('.') + "('x', () => {});"`; and a passing fixture `process.exit(0);` that must produce no failure |
| G7 | A `build-scripts/requirements.txt` with no `pip` block |
| G8 | A verifier block whose install is `npm ci --include=dev` |
| G9 | An allowlist entry with an empty trigger |

A `describe('repository')` block runs every rule on the real files. Floors make an empty walk fail: 12 package directories, 2 buildspecs parsed with a non-empty `pre_build`, at least one test file in each of `src/static`, `tests/postdeploy-verify`, `tests/postdeploy`, and `tests/repo-checks`, and at least one test file in each of the 8 Lambda packages (their `tests/` directories exist in every place the Guard test runs, OD3).

**Mutation checks before committing**, each on a file with no other uncommitted change, restored with `git restore` afterwards: remove `|| exit 1` from the Function loop's test line (G5 fails); add `application-infrastructure/tests/scratch/a.test.js` (G3 fails; delete it); remove the `tests/repo-checks` line from `dependabot.yml` (G1 fails); change the verifier install back to `npm ci --include=dev` (G8 fails, and the verifier's own buildspec test fails).

### 3.12 Login test uses the real page (Requirement 16)

`src/static/tests/login-unverified-tests.jest.mjs` keeps its `describe` titles and its 12 `it` titles. Setup:

```javascript
/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from './helpers/load-page.mjs';

const LOGIN_PAGE = resolve(import.meta.dirname, '../public/login/index.html');

let mockAuthenticateUser;
let mockResendConfirmationCode;
let consoleErrorSpy;
let setTimeoutSpy;

beforeEach(() => {
  jest.useFakeTimers();
  setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
  consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  mockAuthenticateUser = jest.fn();
  mockResendConfirmationCode = jest.fn();
  // The SDK mock must exist before the page script runs (the page's SDK gate returns early without it)
  setupCognitoMock({ authenticateUser: mockAuthenticateUser, resendConfirmationCode: mockResendConfirmationCode });
  const html = loadPage(LOGIN_PAGE);
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, LOGIN_PAGE);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  delete window.AmazonCognitoIdentity;
  delete window.PasswordValidator;
  document.body.innerHTML = '';
});
```

**Observing the redirect.** jsdom cannot navigate, and `window.location` cannot be replaced. Assigning `window.location.href` to the document's current URL reports nothing; assigning any other URL reports `Not implemented: navigation` through `console.error` (checked at design time). Two helpers use that:

```javascript
/** Number of jsdom "Not implemented: navigation" reports so far. */
function navigationReports() {
  return consoleErrorSpy.mock.calls.filter(([e]) => String(e && e.message ? e.message : e).includes('Not implemented: navigation')).length;
}

/**
 * The callback the page scheduled with setTimeout(…, 2000), for the redirect.
 *
 * @returns {Function} The scheduled callback
 */
function scheduledRedirect() {
  const call = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 2000);
  expect(call).toBeDefined();
  return call[0];
}

/**
 * Assert that the scheduled redirect assigns exactly `expectedUrl`: from another URL it
 * navigates (one report), and from `expectedUrl` itself it does not (no new report).
 *
 * @param {string} expectedUrl - Path and query the page should redirect to
 */
function expectRedirectTo(expectedUrl) {
  const redirect = scheduledRedirect();
  const before = navigationReports();
  window.history.replaceState(null, '', '/login/');
  redirect();
  expect(navigationReports()).toBe(before + 1);
  window.history.replaceState(null, '', expectedUrl);
  redirect();
  expect(navigationReports()).toBe(before + 1);
}
```

| Behavior (today's test) | Against the real page |
|-------------------------|------------------------|
| disables email, password, login button on `UserNotConfirmedException` (3 tests) | Same submit helper and `onFailure({ code: 'UserNotConfirmedException' })`; assert `disabled` on `#email`, `#password`, `#login-btn` |
| calls `resendConfirmationCode` | `mockResendConfirmationCode` called once |
| shows the info message when resend succeeds | `#login-error` text equals the real page's message and has `alert-info` and `visible` |
| redirects after 2 seconds | `jest.advanceTimersByTime(1999)` gives no navigation report; `advanceTimersByTime(1)` gives one report |
| encodes the email with `encodeURIComponent` | email `user+special@test.com`; `expectRedirectTo('/register/?verify=' + encodeURIComponent(email))` |
| includes the correct email in `verify` | email `another@example.org`; `expectRedirectTo('/register/?verify=another%40example.org')` |
| re-enables email, password, and the button with "Log In" on resend failure (3 tests) | resend callback called with an error; assert `disabled === false` and `textContent === 'Log In'` |
| shows the error message on resend failure | `#login-error` text equals the real page's message |

The real page renders `#login-btn` disabled and enables it as its last statement (pin spec), so the suite also asserts once, after `executePageScripts`, that `#login-btn` is enabled. If the real page behaves differently from today's copy in any of the 12 behaviors, the agent records the difference and stops; it does not edit the page. `tests/helpers/load-page.mjs` changes only by the import in 3.6 (Requirement 16.4).

### 3.13 Documentation (Requirement 17)

**`docs/developer/testing.md`**, rewritten. Outline:

1. `# Testing` and an overview: each package has its own `package.json`, lockfile, Jest config, and pipeline step; nothing is run from `application-infrastructure/src/`.
2. **Where each test runs**: one table row per package (12 rows plus the Python tests): location, local command, stage and step, lint script, audit lines, install flags. Commands use `npm ci --include=dev` and `NODE_ENV=test npm test` in the package directory; `tests/postdeploy` has the Linux-only note (GNU `sed`, `grep -P`).
3. **How the pipeline gates**: CodeBuild fails a phase when a list item exits non-zero; inside a multi-line entry only a command's own `|| exit 1` stops the build. Which lines gate (lint, tests, production audit at high, all-scope audit at critical) and which only warn (all-scope high).
4. **Audit policy**: production scope at `high`, all scopes at `critical` (with `--include=dev`, and why), high warns; Dependabot alerts on GitHub `main` show the warned advisories; a critical advisory with no fix is handled with an `overrides` entry, as in [release-process.md](release-process.md#dev-tool-overrides), because `npm audit` has no dismissal mechanism. The production audit is a no-op in packages with no production dependencies.
5. **Writing new tests**: `*.jest.mjs` in every package, importing from `@jest/globals`; existing `*.test.js` files stay; timeouts; restore mocks and globals in `afterEach`; property tests that spawn processes limit `numRuns`; never run `npm test` or a test runner from inside a test.
6. **The guard test**: what G1 to G9 enforce, the failure message format, and how to add a package (Dependabot entry, buildspec block, `testMatch`) or a manual test (allowlist entry with command and trigger).
7. **Manual checks**: the doc-ai smoke test, its command, its trigger, and that only the owner runs it.
8. Kept and updated from today's page: mocking AWS services with `aws-sdk-client-mock`, mocking getter properties, test isolation, the prototype pollution guard, debugging and reproducing a property failure, runaway processes. Paths use `read-function` and the other real package names.

The page mentions none of `application-infrastructure/src/.nvmrc`, `npm install` from `application-infrastructure/src/`, `test:unit`, `test:integration`, `test:performance`, `lambda/read/tests`, or "four Lambda functions" (Requirement 17.2). The `docs/developer/README.md` line keeps its link and gets the description "Where each package's tests run, what gates the build, and how to write tests".

**Other files:**

| File | Edit |
|------|------|
| `docs/developer/release-process.md:30` | "The skill runs three update skills in order, reports the two CDN pins, then runs every test suite, then the allow-list check, …" |
| `release-process.md:42-43` ("What `prepare-release` does") | Item 1 adds "then reports newer releases and advisories for the two pinned CDN scripts (Redoc and the Cognito SDK) without changing them"; item 2 names `tests/repo-checks` (and `tests/postdeploy`) |
| `release-process.md:144` and the "Eleven `package.json` files" sentence above it | `tests/kiro-skills` becomes `tests/repo-checks`, the count as revive left it |
| `release-process.md:173` "Build tests" row | Checks: "Each Lambda function's and layer's lint, tests, production audit, and all-scope audit; the Python script tests; the repo checks (skill format, guard test)". Cannot stop: "Upstream schema drift after vendoring; a high-severity dev-dependency advisory (it only warns)" |
| `release-process.md`, new short section "npm audit in the pipeline" before "Dev-tool overrides" | The policy from `testing.md` section 4, one paragraph and a link |
| `.kiro/skills/prepare-release/SKILL.md` | `:36` rename (3.4) and the CDN paragraph (3.10) |
| `docs/developer/documentation-semantic-search.md:114` and `:134` | `testMatch` now matches `**/tests/**/*.test.js` and `**/tests/**/*.jest.mjs`; the smoke file stays outside both. After `:140`, add "When to run: after a change to `doc-ai-common`'s embedding or vector-store code, or to its `@aws-sdk/client-s3vectors` version. The owner runs it; it writes to S3 Vectors and calls Bedrock." |
| `DEPLOYMENT.md:258-281` | The same "When to run" sentence after the section's first paragraph |
| `ARCHITECTURE.md:928-931` (as revive left it) | "Three packages are installed, linted, tested, and audited in the `pre_build` phase, before any script runs:" followed by `src/static`, `tests/postdeploy-verify` (also lints `postdeploy-scripts`), and `tests/postdeploy`, each installed with `npm ci --include=dev --ignore-scripts`; a failing step stops the build before the site is built or published |
| `ARCHITECTURE.md:940` | "2. **Pre-build** — Run the Python unit tests for the build scripts; lint, test, and audit all Lambda functions and layers (a failing test or audit stops the build); run the repository checks; create SSM parameters (hash salt, domain lists) if they don't exist" |
| `docs/developer/code-style.md:46` | "Every package is linted with `eslint` and `--max-warnings 0`: the Lambda functions and layers and `tests/repo-checks` in the Build stage, and `src/static`, `tests/postdeploy-verify` (which also lints `postdeploy-scripts/*.js`), and `tests/postdeploy` in the PostDeploy stage. Inline `<script>` blocks in the HTML pages are not linted." The "Build gate" section around it is adjusted to match |
| `CONTRIBUTING.md:55-61` | File pattern: "`*.test.js` (existing) and `*.jest.mjs` (new tests)". "Running Tests" becomes: run tests in the package you changed, `cd application-infrastructure/src/lambda/<package> && npm ci --include=dev && NODE_ENV=test npm test`, and a link to [docs/developer/testing.md](docs/developer/testing.md) for every package |
| `ISSUE.md` (this spec) | Sibling links point to `../0-0-8-revive-postdeploy-tests/ISSUE.md`; no other text changes |

`docs/admin-ops` and `docs/end-user`: `grep -rn -i -E "kiro-skills|testing.md|npm audit|npm test|lint" docs/admin-ops docs/end-user` today finds only the generic sidecar CI examples in `docs/admin-ops/deployment/sidecar-metadata-*.md`, which describe other repositories' builds. The agent repeats the search after the edits and records the result (Requirement 17.9).

All edited Markdown: one H1, no skipped heading level, a language on every fence, relative links checked to resolve (Requirement 17.11).

### 3.14 Changelog (Requirement 22)

In the final task, repeat the version lookup. If `## v0.0.8 (unreleased)` is the newest heading and the only `(unreleased)` heading, add these under it, after the `### Security` section and in the convention's category order, merging into an existing `### Fixed` or `### Changed` heading if one exists. The `- TODO` line stays.

```markdown
### Fixed

- **`buildspec.yml`: Build stage fails when a Lambda test or production audit fails** - In each Lambda function and layer, a failing test or a high-severity production `npm audit` finding did not fail the Build stage, because CodeBuild judges a multi-line command by its last command. The build now stops at the failing package, before anything deploys. Affects v0.0.6 through v0.0.7. Run each package's tests before you push. [Spec: 0-0-8-prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/)
  - `docs/developer/testing.md` was rewritten. It described scripts, paths, and an install location that no longer exist.

### Changed

- **Pipeline test, lint, and audit coverage** - Every package now lints, tests, and audits in a pipeline stage, and Dependabot watches all of them. See [Testing](docs/developer/testing.md). [Spec: 0-0-8-prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/)
  - `buildspec.yml`, `buildspec-postdeploy.yml`: all 12 packages run `npm audit --include=dev`, which fails the build on a critical advisory and warns on a high one.
  - `src/static`, `postdeploy-scripts`, `tests/postdeploy-verify`, `tests/postdeploy`, `tests/repo-checks`: linted with `--max-warnings 0`; the test packages and `src/static` install with `npm ci --ignore-scripts`.
  - `buildspec.yml`: the Build stage runs the Python unit tests in `build-scripts` and the repository checks, including a guard test that fails when a package or test file is left out of the pipeline.
  - `tests/kiro-skills` is renamed `tests/repo-checks`.
  - Lambda functions and layers: Jest also discovers `*.jest.mjs` test files.
  - `.github/dependabot.yml`: one npm entry for the 12 package directories and a GitHub Actions entry. It takes effect when `main` is pushed to GitHub.
  - `prepare-release` skill: reports newer releases and advisories for the pinned Redoc and Cognito SDK scripts.
```

Deleted and moved tests get no entry (Requirement 22.4). No issue link (the issue has no GitHub number).

### 3.15 Phase 3 commits

Each commit is made after its own checks pass and a scan (R1). All stay local until the Phase 3 push. The "Window" column says whether the commit may be made before revive is finished (Requirement 1.6, OD2): window commits change no Revive file and need none of revive's suites.

| # | Window | Content | Checks before committing |
|---|--------|---------|--------------------------|
| C1 | yes | 3.1, 3.2 (new real tests, moved tests, deleted suites), the Coverage map in `VERIFICATION.md`, the handoff note in `0-0-8-check-bucket-access-tag/ISSUE.md` | read-function and the new test files pass; each new test has a recorded break-and-restore check; counts recorded |
| C2 | yes | 3.3 (8 configs, 8 `package.json` files) | Every Lambda package's counts; the discovery probe |
| C3 | yes | 3.4 (move, pins, lockfile, header comment; not the `SKILL.md` and `release-process.md` references) | Skill-format test 4 passed |
| C4 | yes | 3.6 for `src/static` and `tests/repo-checks` (configs, lint scripts, `load-page.mjs` import, test-file fixes) | `npm run lint` exits 0 in both; `public/js/password-validator.js` unchanged; both packages' tests pass |
| C5 | yes | 3.12 (login test) | `src/static` passes; 12 behaviors listed in the record |
| Gate | | Revive-finished check; Sync (R4); full local gate if the Sync changed `dev`; record what revive delivered (Requirement 11.1) | |
| C6 | no | 3.6 for `tests/postdeploy-verify` (with `postdeploy-scripts`) and `tests/postdeploy` (configs, `eslint` pins, lint scripts, lockfiles, fixes) | `npm run lint` exits 0 in all 12 packages; the postdeploy-scripts listing; assertion-keyword diff; verifier and revive suites pass unchanged |
| C7 | no | 3.5, 3.7, 3.8, 3.9, 3.11 (both buildspecs, verifier and revive buildspec tests, Dependabot, Guard test) | YAML parses; Guard test, verifier, and revive packages pass; mutation checks; revive-block deletion check; Dependabot validation (R10) |
| C8 | no | 3.10, 3.13 (skill, docs, `ISSUE.md`), and the rename's `SKILL.md` and `release-process.md` references | Skill-format test; the `git grep` rename check; Markdown checks; the `docs/admin-ops` and `docs/end-user` search |
| Push | | C1 to C8 (and any Sync merge commit) together | Full local gate (R2), then R3 and R4 |
| C9 | | `CHANGELOG.md` (3.14), the Phase 3 record, `tasks.md` | Pushed to `dev` only |

## Autonomous execution runbook (Requirements 18 to 21)

### R0. AWS shell setup

```bash
set +x                                  # never trace in a shell that holds .env values
set -a; . ./.env; set +a                # repository root; values are exported to this shell only
PIPELINE_NAME="${PIPELINE_ARN##*:}"
AWS=(aws --profile "$PROFILE" --region "$REGION" --no-cli-pager)

# Read-only AWS call. On failure print only the error code, never the message (it can hold ARNs).
awsq() {
  local err rc
  err=$(mktemp)
  "${AWS[@]}" "$@" 2>"$err"; rc=$?
  if [ "$rc" -ne 0 ]; then
    grep -o -m1 -E 'An error occurred \([A-Za-z]+\)|Unable to locate credentials|Could not connect' "$err" || echo "aws call failed (exit $rc)"
  fi
  rm -f "$err"
  return "$rc"
}

# Replace .env values in any text before it is shown or recorded. Values come from the
# environment, never from the command line. Longest values first, so an ARN is masked whole.
mask() {
  python3 -c '
import os, sys
e = os.environ
pairs = [(e.get(n, ""), "${%s}" % n) for n in ("TEST_MCP_API_KEY", "PIPELINE_ARN", "CLOUDFRONT_DIST_ARN", "MCP_ENDPOINT", "CLOUDFRONT_DOMAIN", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME")]
parts = [e.get(n, "") for n in ("PREFIX", "PROJECT_ID", "STAGE_ID")]
if all(parts):
    pairs.append(("-".join(parts), "${PREFIX}-${PROJECT_ID}-${STAGE_ID}"))
arn = e.get("PIPELINE_ARN", "").split(":")
if len(arn) > 4 and arn[4]:
    pairs.append((arn[4], "<account-id>"))
pairs = sorted((p for p in pairs if p[0]), key=lambda p: -len(p[0]))
for line in sys.stdin:
    for value, name in pairs:
        line = line.replace(value, name)
    sys.stdout.write(line)
'
}
```

Every AWS, `curl`, or log output that is shown or copied into `VERIFICATION.md` goes through `| mask`. Never run `echo`, `cat`, `env`, `printenv`, `set -x`, `bash -x`, or `curl -v` in an AWS shell. `TEST_MCP_API_KEY` is loaded but no step uses it (L14). Shell variables that hold names built from `.env` values (log group, build ID, pipeline name) are used as arguments and never printed.

### R1. Secrets scan before each commit (Requirement 18.11, OD1)

In an AWS shell, after staging by explicit paths and writing the message file:

```bash
scan_staged() {  # $1 = commit message file. Prints variable names and file names only.
  python3 - "$1" <<'PY'
import os, subprocess, sys
e = os.environ
values = {n: e.get(n, "") for n in ("TEST_MCP_API_KEY", "PIPELINE_ARN", "CLOUDFRONT_DIST_ARN",
          "CLOUDFRONT_DOMAIN", "MCP_ENDPOINT", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME")}
arn = e.get("PIPELINE_ARN", "").split(":")
values["account ID in PIPELINE_ARN"] = arn[4] if len(arn) > 4 else ""
parts = [e.get(n, "") for n in ("PREFIX", "PROJECT_ID", "STAGE_ID")]
values["${PREFIX}-${PROJECT_ID}-${STAGE_ID}"] = "-".join(parts) if all(parts) else ""
# >! Argument list, no shell; no value is passed on a command line.
diff = subprocess.run(["git", "diff", "--cached", "--no-renames", "-U0", "--no-color"],
                      capture_output=True, text=True, check=True).stdout
added, current = {}, None
for line in diff.splitlines():
    if line.startswith("+++ "):
        current = line[6:] if line.startswith("+++ b/") else None
    elif line.startswith("+") and current:
        added.setdefault(current, []).append(line[1:])
with open(sys.argv[1], encoding="utf-8") as f:
    added["<commit message>"] = [f.read()]
hits = 0
for name, value in values.items():
    if not value:
        print("skipped, empty: " + name)
        continue
    for path, lines in added.items():
        if any(value in l for l in lines):
            print("MATCH: " + name + " in " + path)
            hits += 1
print("scan: %d match(es)" % hits)
sys.exit(1 if hits else 0)
PY
}
MSG=$(mktemp); printf '%s\n' "0-0-8-prune-tests-and-ensure-automation: <subject>" > "$MSG"
git diff --cached --stat
scan_staged "$MSG" && git commit -F "$MSG"; rm -f "$MSG"
```

On a match: unstage, replace the value as in Requirement 18.9, re-stage, scan again. A match in a test or fixture where the replacement would change an assertion stops the run (Requirement 18.11). `git diff --cached --no-renames` makes the `git mv` of `tests/kiro-skills` a delete plus an add, so the moved files are scanned in full.

### R2. Local gate (Requirement 19.1, 19.2)

In a test shell (no `.env`). Phase 1 runs the Lambda part. Phase 3 runs the Packages touched so far (Requirement 19.1) and the Python tests: before C6 that leaves out `tests/postdeploy-verify` and `tests/postdeploy`, whose state in the window is revive's (a mid-revive `tests/postdeploy` can be red on purpose); from C6 on, and before the Phase 3 push, it runs all 12. A package with no `lint` script yet is recorded as "no lint script", not as a failure.

```bash
set -o pipefail
LAMBDA_PKGS="auth-function cleanup-function doc-indexer read-function s3-vectors-provisioner layers/doc-ai-common layers/search-common layers/tier-common"
OTHER_PKGS="src/static tests/postdeploy-verify tests/postdeploy tests/repo-checks"
ps aux | grep -E "jest|node.*test" | grep -v grep          # before: note any other agent's processes, leave them alone
for p in $LAMBDA_PKGS; do
  ( cd "application-infrastructure/src/lambda/$p" || exit 1
    timeout 300s npm run lint >/dev/null 2>&1; echo "$p lint=$?"
    NODE_ENV=test timeout 900s npm test 2>&1 | grep -E '^(Test Suites|Tests):'; echo "$p test=${PIPESTATUS[0]}"
    timeout 120s npm audit --omit=dev --audit-level=high >/dev/null 2>&1; echo "$p audit-prod=$?"
    timeout 120s npm audit --include=dev --audit-level=critical >/dev/null 2>&1; echo "$p audit-all-critical=$?"   # Phase 3
  )
done
for p in $OTHER_PKGS; do                                    # Phase 3
  ( cd "application-infrastructure/$p" || exit 1
    timeout 300s npm ci --include=dev --ignore-scripts >/dev/null 2>&1; echo "$p ci=$?"
    timeout 300s npm run lint >/dev/null 2>&1; echo "$p lint=$?"
    NODE_ENV=test timeout 600s npm test 2>&1 | grep -E '^(Test Suites|Tests):'; echo "$p test=${PIPESTATUS[0]}"
    timeout 120s npm audit --include=dev --audit-level=critical >/dev/null 2>&1; echo "$p audit-all-critical=$?"
  )
done
PYTHONDONTWRITEBYTECODE=1 timeout 120s python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py' 2>&1 | tail -3   # Phase 3
ps aux | grep -E "jest|node.*test" | grep -v grep          # after: no process started by this run is left
git status --short                                          # the gate changed no tracked file
```

The local gate never runs `npm audit fix`, which would rewrite lockfiles. The Lambda packages use their existing `node_modules`; if one is missing, run `npm ci --include=dev` there first. The Guard test runs as part of `tests/repo-checks`. The per-package `Test Suites:` and `Tests:` lines are the Local baseline.

### R3. Idle check (Requirement 19.3)

```bash
awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text | mask
```

The newest execution (first line) must not be `InProgress` or `Stopping`. If it is, poll every 60 s for up to 20 minutes, then stop and report. In `SUPERSEDED` mode a push during another run would replace it.

### R4. Git procedure (Requirements 1.4, 1.9, 18.1, 18.2, 19.3, 19.4, OD2, OD4)

Run the block one step at a time, not as one script. A failing command or a printed `GIT:` or `STOP:` line ends the procedure at that step. Set `PHASE=1` for every Sync from task 1.1 through the Phase 1 Record push (task 6.2), and `PHASE=3` from task 8.1 on.

```bash
git switch dev
git fetch origin
BEFORE=$(git rev-parse dev)   # dev before the Sync; holds every commit of this spec
BS=application-infrastructure/buildspec.yml
# Phase 1 buildspec check, before any merge (Requirement 1.4, OD4)
if [ "$PHASE" = 1 ] && [ -n "$(git log --full-history --format=%H "$BEFORE..origin/dev" -- "$BS")" ]; then
  echo "STOP: the Sync would bring in a change to $BS; no merge, no push"
  git log --format=%H --name-only "$BEFORE..origin/dev"   # record: incoming SHAs and their paths only
fi
# Sync (OD2): bring origin/dev into dev. Never rebase.
if git merge-base --is-ancestor origin/dev dev; then
  echo "sync: dev contains origin/dev"
elif git merge-base --is-ancestor dev origin/dev; then
  git merge --ff-only origin/dev
else
  git merge --no-ff -m "0-0-8-prune-tests-and-ensure-automation: merge origin/dev into dev" origin/dev ||
    { git merge --abort; echo "GIT: merge conflict, stopped"; }
fi
[ "$(git rev-parse dev)" = "$BEFORE" ] || echo "sync: dev changed, re-run the local gate (R2) before pushing"
# Phase 1 buildspec check, after the Sync and before any push (Requirement 1.4, OD4)
if [ "$PHASE" = 1 ] && [ -n "$(git diff --name-only "$BEFORE" HEAD -- "$BS")" ]; then
  echo "STOP: the Sync changed $BS; push nothing, do not reset dev"
  git log --format=%H --name-only "$BEFORE..HEAD"         # record: incoming SHAs and their paths only
fi
git merge-base --is-ancestor origin/test dev || echo "STOP: origin/test has commits that dev lacks"
git log --oneline origin/test..dev            # ride-along check (Requirement 19.3)
git status --porcelain --untracked-files=no   # only the owner's TODO.md may show
git push origin dev
git switch test
git merge --ff-only origin/test
git merge --ff-only dev
git push origin test
git switch dev
```

- **Phase 1 `buildspec.yml` check (Requirement 1.4, OD4).** With `PHASE=1`, the procedure checks twice that the Sync brings no change to `application-infrastructure/buildspec.yml`, so the Gate commit stays the only Phase 1 commit that touches it and revive's first-push check (revive Requirement 9.2) finds it by that path. The first check runs after `git fetch origin` and before any merge: `git log --full-history --format=%H "$BEFORE..origin/dev" -- application-infrastructure/buildspec.yml` lists every incoming commit that changes the file, including merge commits, and must print nothing. If it prints a SHA, the agent does not merge, fast-forward, or push; it records the output of `git log --format=%H --name-only "$BEFORE..origin/dev"` (commit SHAs and paths only, no subjects or authors) in `VERIFICATION.md`, and stops and reports. The second check runs after the Sync and before `git push origin dev`: `git diff --name-only "$BEFORE" HEAD -- application-infrastructure/buildspec.yml` must print nothing. `BEFORE` already holds all of this spec's commits, so this diff shows only what the Sync brought in. If it prints the path, the agent pushes nothing, leaves `dev` as it is (no reset, Requirement 18.2), records `git log --format=%H --name-only "$BEFORE..HEAD"`, and stops and reports. The check applies to every Phase 1 Sync: task 1.1, push 1, push 2, any Phase 1 Fix push, and the Phase 1 Record push. It does not apply in Phase 3, where C7 changes `buildspec.yml` on purpose.
- **Before the first commit of a series** (the Gate commit, the Phase 1 Record commit, C1), run the Sync too. With no local commits it can only fast-forward.
- **After a Sync that changed `dev`**, run the local gate (R2) again before the push. A failure there is handled like a failing run: fix on `dev` (R8), except that a failure in another spec's code stops the run (Requirement 19.12).
- **Ride-along check.** `git log --oneline origin/test..dev` may list only this spec's commits (including its Sync merge commits) and commits whose test-stage verification is recorded in their own spec, such as the pin spec's two records and revive's final dev-only record commit. Anything else stops the run.
- The Sync merge commit's message is fixed and holds no value; the commit adds only content already on `origin/dev`, so R1 is not run for it (Requirement 18.11).
- On a merge conflict, the Sync aborts the merge; switch to `dev`, record, and stop. If either `--ff-only` merge on `test` fails, switch to `dev` and stop with the exact commands for the owner. If `origin` rejects a push, stop and report; never pull and retry. If the sandbox refuses `git push`, stop with the commits ready and the commands listed.
- **Dev-only pushes** (the Phase 1 Record commit, the C9 commit) run the steps up to `git push origin dev`.
- `TODO.md` holds the owner's uncommitted edit; it is never staged, and `git switch` carries it as long as `dev` and `test` have the same `TODO.md`. If `git switch` refuses because of local changes, stop.
- Stage only explicit paths. Never stage `TODO.md`, `.env`, or another spec's files (Requirement 1.9).

### R5. Find and poll the execution (Requirement 19.6)

```bash
SHA=$(git rev-parse origin/test)
# Every 30 s, up to 5 minutes, until an execution for SHA (or a newer one containing it) appears
awsq codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 10 \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text |
while read -r id status rev; do
  [ "$rev" = "$SHA" ] && { echo "$id $status exact"; break; }
  git merge-base --is-ancestor "$SHA" "$rev" 2>/dev/null && { echo "$id $status contains"; break; }
done
# Every 60 s, up to 30 minutes, until Succeeded, Failed, Stopped, or Superseded
awsq codepipeline get-pipeline-execution --pipeline-name "$PIPELINE_NAME" --pipeline-execution-id "$EXEC_ID" \
  --query 'pipelineExecution.status' --output text
# Stage and action results, and the CodeBuild build IDs
awsq codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter pipelineExecutionId="$EXEC_ID" \
  --query 'actionExecutionDetails[].[stageName,actionName,status]' --output text
BUILD_ID=$(awsq codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter pipelineExecutionId="$EXEC_ID" \
  --query "actionExecutionDetails[?stageName=='Build'].output.executionResult.externalExecutionId | [0]" --output text)
awsq codebuild batch-get-builds --ids "$BUILD_ID" --query 'builds[0].phases[].[phaseType,phaseStatus]' --output text
read -r GROUP STREAM < <(awsq codebuild batch-get-builds --ids "$BUILD_ID" --query 'builds[0].logs.[groupName,streamName]' --output text)
```

The same with `stageName=='PostDeploy'` gives the PostDeploy build. If none appears in 5 minutes, or the execution does not finish in 30 minutes, stop and report. A `Superseded` execution whose replacement contains the SHA is followed; otherwise stop and report. The build ID's project part is a name built from `.env` values; the record keeps only the part after the colon.

### R6. Read the logs (Requirements 19.7 to 19.9)

```bash
awsq logs filter-log-events --log-group-name "$GROUP" --log-stream-names "$STREAM" \
  --filter-pattern "$PATTERN" --query 'events[].message' --output text | mask
```

| Run | `PATTERN` | Lines copied |
|-----|-----------|--------------|
| Phase 1 push 1 | `?"Processing function" ?"Processing layer" ?"max-warnings" ?"Test Suites:" ?"Tests:" ?FAIL ?"Phase complete"` | The lines named in 1.5 step 5 |
| Phase 1 push 2, Phase 1 Fix push | the same plus `?vulnerabilities` | Per package: `Processing …`, lint, `Test Suites:`, `Tests:`, production audit result |
| Phase 3, Build | the same plus `?"WARN: npm audit" ?"tests in" ?"FAILED (" ?"Repository Checks"` | Also each package's two all-scope audit results, the Python `Ran N tests in …` line, and the repo-checks lint, `Test Suites:`, and audit lines. For the Python `OK` line, read the events right after `Ran` with `get-log-events --start-time <its timestamp> --limit 5` |
| Phase 3, PostDeploy | `?"--- " ?"max-warnings" ?"Test Suites:" ?"Tests:" ?vulnerabilities ?"WARN: npm audit" ?"Deployment complete" ?"Outcome:" ?"Phase complete"` | Per block: lint, `Test Suites:`, audit lines; `[04-consolidate-and-deploy] INFO: Deployment complete`; `[05-verify-deployment] INFO: Outcome: passed` and its counts. A bucket name in `04`'s line is written as `${S3_STATIC_HOST_BUCKET}` |

A `WARN: npm audit` line is recorded and reported; it does not fail the run.

### R7. Stage health (Requirement 19.9)

After every green run except a green push 1 (1.5 step 5a, Requirement 4.8), one unkeyed request. The URL reaches `curl` through its config on stdin, so it is not on the command line, and `curl`'s own error text, which can name the host, is discarded:

```bash
BODY=$(mktemp)
CODE=$(printf 'url = "%s"\n' "$MCP_ENDPOINT" | curl -sS --max-time 20 -K - -o "$BODY" -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' 2>/dev/null); RC=$?
echo "http=$CODE curl_exit=$RC"
python3 -c 'import json,sys; r=json.load(open(sys.argv[1])).get("result") or {}; v=r.get("supportedVersions"); print("supportedVersions:", v if isinstance(v, list) else "missing")' "$BODY"
rm -f "$BODY"
```

Pass: `http=200` and a `supportedVersions` list. The public tier allows 50 counted requests per hour per IP; this is one request per run.

### R8. Failures, Fix pushes, and the cap (Requirements 19.10 to 19.12)

No Phase 1 Fix commit changes `buildspec.yml` (Requirement 1.4). A green push 1 is not a Fix push: it stops the run (OD5).

| Situation | Action | Counts toward the cap of 3 |
|-----------|--------|----------------------------|
| Push 1 red only as expected | Proof recorded; continue to the Revert commit | Planned |
| Push 1 red for another reason (second failing test, lint failure, failure before the Function loop) | Fix on `dev` with the probe kept; local gate; Fix push expected red exactly as push 1; revert only after a run matches Requirement 4.3 | Yes |
| Push 1 green, or a Fix push expected red in the push 1 way comes back green (OD5) | The gate did not work. Not a Fix push: record the run as in 1.5 step 5a, push nothing more, make no Revert commit, revert nothing, do not edit `buildspec.yml`; stop and report (R9) | No (no Fix push is made) |
| Push 2 red in any package | Fix on `dev`; local gate; Fix push expected green; Phase 1 ends when it is `Succeeded` | Yes |
| A Phase 1 failure that only a `buildspec.yml` change could fix | No fix (Requirement 1.4); record the evidence as in 1.5 step 5a; push nothing more; stop and report (R9) | No |
| Phase 3 push red in this spec's change | Fix on `dev`; local gate; Fix push expected green | Yes |
| A flake with no code change | One re-run with an empty commit, `git commit --allow-empty -F "$MSG"` with the Spec prefix | Yes |
| The failure is in another spec's code | Record the evidence and stop | No |
| npm registry unreachable during an audit | Treated as a failure (fail closed); a re-run is the flake rule above | Yes |
| After 3 Fix pushes | Stop; leave `test` where it is; report the execution ID, the masked log lines, and what was tried | n/a |

### R9. Stop-and-report conditions

The agent stops, records the step and the evidence in `VERIFICATION.md`, and reports to the owner when: the pipeline stays busy for 20 minutes; `git log origin/test..dev` lists an unexpected commit; the Sync hits a merge conflict; in Phase 1, the Sync would bring in, or brought in, a change to `application-infrastructure/buildspec.yml` (R4, Requirement 1.4, OD4; the record holds only the incoming commit SHAs and paths); Phase 1 push 1, or a Fix push expected red in the push 1 way, comes back green (1.5 step 5a, Requirement 4.8, OD5; nothing more is pushed, no Revert commit is made, nothing is reverted, `buildspec.yml` is not edited, and the record stays uncommitted); a Phase 1 failure could be fixed only in `buildspec.yml` (Requirement 19.10); `origin/test` is not an ancestor of `dev`; an `--ff-only` merge or a push fails, or the sandbox refuses `git push`; the local gate after a Sync fails in another spec's code; no execution appears in 5 minutes or it does not finish in 30; an execution is superseded by one that does not contain the SHA; revive is not finished before C6 or the Phase 3 push; a skipped test has no disposition; the real login page differs from the copied behavior; a critical advisory exists locally; the secrets scan matches inside an assertion; a failure is in another spec's code; or the cap is reached.

### R10. Dependabot verification limits (Requirement 20)

Locally, once, not committed, from a test shell:

```bash
cd application-infrastructure/tests/postdeploy-verify
SCHEMA=$(mktemp)
timeout 30s curl -sS -o "$SCHEMA" https://json.schemastore.org/dependabot-2.0.json
node --input-type=module -e '
import fs from "node:fs"; import Ajv from "ajv"; import { load } from "js-yaml";
const ajv = new Ajv({ strict: false, allErrors: true });
const validate = ajv.compile(JSON.parse(fs.readFileSync(process.argv[1], "utf8")));
const doc = load(fs.readFileSync("../../../.github/dependabot.yml", "utf8"));
console.log("version", doc.version, "valid", validate(doc), JSON.stringify(validate.errors || []));
' "$SCHEMA"
rm -f "$SCHEMA"
```

The verifier package already pins `ajv` and `js-yaml`. If the schema uses a draft the default `Ajv` class does not support, use `ajv/dist/2019` or `ajv/dist/2020` as the schema's `$schema` says. The record notes that SchemaStore is community-maintained, not GitHub's. The Guard test (G1, G7) is the committed check.

`VERIFICATION.md` states that nothing on GitHub changes when `dev` or `test` is pushed, and that GitHub's acceptance of the file, the weekly jobs, and the pull-request count can be checked only after the owner pushes `main` to GitHub, with `gh api repos/63Klabs/atlantis-mcp/actions/runs` (event `dynamic`, names starting `npm_and_yarn in`, and the GitHub Actions job).

### R11. `VERIFICATION.md` skeleton (Requirement 21)

```markdown
# Verification record: 0-0-8-prune-tests-and-ensure-automation

All names built from .env values are written as expressions, and account IDs as <account-id>.

## Phase 1
### Baseline and Local baseline
(start commit; per-package suites and tests before and after the gate commit)
### Timing test deletion
(the test, and why: it measures the mock's own 100 ms delay with Date.now() and checks no product behavior)
### Push 1 (gate and probe, expected red)
(SHAs, execution ID, start, end, duration, stage statuses, PRE_BUILD and BUILD statuses, matched lines, each point of Requirement 4.3 with pass or fail; if the run was green: the execution ID, the build UUID, the statuses, and the auth-function lines, then stop, Requirement 4.8)
### Push 2 (revert, expected green)
(SHA, execution ID, duration, per-package lines, server/discover result)
### Fix pushes
(none, or each with reason and result; cap used n of 3)

## Phase 3
### Revive finished
(record present, last revive commit, execution and status; differences from Requirement 11.1)
### Deleted files and evidence
### Coverage map
### Discovery probe, rename check, lint listing for postdeploy-scripts, mutation checks
### Dependabot local validation
### Documentation check (docs/admin-ops, docs/end-user)
### Phase 3 push
(SHA, execution ID, Build and PostDeploy lines, WARN lines if any, server/discover result)

## Owner checks
- [ ] Promote test → beta → main and push main to GitHub
- [ ] Confirm Dependabot accepts the config and its jobs succeed (or let an agent check read-only after that push)
- [ ] Run the doc-ai smoke test when its trigger applies
- [ ] Push on the agent's behalf if the sandbox refused git push (Phase 1: push 1, wait for its red run, then push 2)
- [ ] Decide how to proceed if Phase 1 push 1 came back green and the agent stopped (Requirement 4.8, OD5)
- [ ] Decide whether to wait or release the order if revive was not finished when Phase 3 was ready
- [ ] Update the TODO.md lines for this spec and revive (suggested wording: …)

## Separate issues for the owner to create
- L16: enable no-undef in the 8 Lambda ESLint configs and replace the fail(...) calls
- L17: npm audit fix --force after the tests, and npm install instead of npm ci in the Function loop
```

## Data Models

No stored data, API contract, cache key, template parameter, or IAM change. New repository files: the Guard test and its helper, four ESLint configs, the new `dependabot.yml`, and `VERIFICATION.md`.

## Correctness Properties

| # | Property | Holds after | Checked by |
|---|----------|-------------|------------|
| CP1 | A failing test or production audit in any Lambda package fails Build `PRE_BUILD` at that package | Phase 1 | Push 1 (auth-function); G5 for the Layer loop |
| CP2 | No test runs nowhere: every test-looking file is discovered by its package's Jest config or is in `MANUAL_TESTS` | Phase 3 | G3, G9 |
| CP3 | Every package is placed in exactly one pipeline step and in Dependabot | Phase 3 | G1, G2 |
| CP4 | Every gating line inside a multi-line entry ends with `\|\| exit 1`; only the all-scope high line warns; every all-scope audit has `--include=dev` | Phase 3 | G5 |
| CP5 | No skip call outside `MANUAL_TESTS` | Phase 3 | G6 |
| CP6 | Packages outside the Lambda loops install without install scripts | Phase 3 | G8, verifier buildspec test |
| CP7 | Every removed or skipped test has one disposition | Phase 3 | Coverage map |
| CP8 | Lint fixes change no assertion and no published output | Phase 3 | Assertion-keyword diff; unchanged verifier and revive suites |
| CP9 | No `.env` value in any commit, record, or output | Whole run | R0 `mask`, R1 scan |

## Testing Strategy

- **New tests are Jest `*.jest.mjs`**: the Guard test, and the rewritten login test (already `*.jest.mjs`). Moved tests go into existing CommonJS `*.test.js` counterparts (Requirement 6.4).
- **No test spawns a process or uses the network.** The Guard test reads files; the login test uses jsdom. The verifier's existing `bash -n` check is unchanged. No property test is added, so no `numRuns` change is needed; if one is added to the Guard test later and it spawns anything, it must use at most 3 runs and a 120 s timeout (workspace rule).
- **Timeouts.** Jest's default 5 s per test holds for the Guard test and the login test. Shell runs use `timeout` as in R2.
- **No test calls `npm test` or a test runner.** The gate commands run from a shell (R2).
- **Red checks.** Phase 1: the probe (CodeBuild). Phase 3: the Guard test's fixtures and mutation checks (3.11), the revive-block deletion check (3.7), and the login test's navigation control (`expectRedirectTo` requires one report from another URL).
- **Baselines.** Phase 1 and Phase 3 each compare CodeBuild's per-package counts with the Local baseline taken on the pushed tree.

## Error Handling

| Failure | Effect | Action |
|---------|--------|--------|
| Counts differ from the Local baseline in CodeBuild | Run does not match its expectation | R8 |
| A lint fix would change an assertion or a published output | Not allowed (Requirements 10.3, 10.6) | Keep the code, fix the finding another way (rename, `_` prefix, binding removal); if impossible, stop and report |
| The real login page differs from the copy | Product behavior question | Record and stop; do not edit the page |
| Revive's delivery differs from Requirement 11.1 | Plan differs from the tree | Work against `origin/test`, record the difference (Requirement 11.1) |
| `git revert --no-commit` touches anything but the probe | Unexpected tree | `git revert --abort`; stop and report |
| The Sync hits a merge conflict | `dev` unchanged after the abort | `git merge --abort`; stop and report (R4) |
| In Phase 1, `origin/dev` brings in a change to `buildspec.yml` | The Gate commit would no longer be the only Phase 1 commit that touches it (Requirement 1.4) | No merge and no push; record the incoming commit SHAs and paths only; stop and report (R4, OD4) |
| Phase 1 push 1 (or a Fix push expected red in the push 1 way) comes back green | The gate did not stop the Build at the probe; fixing it would need a second Phase 1 commit to `buildspec.yml` (Requirement 1.4) | Not a Fix push. Record the execution ID, build UUID, statuses, and log lines, no `.env` value; push nothing more; no Revert commit, no revert, no `buildspec.yml` edit; stop and report (1.5 step 5a, R8, R9, OD5) |
| A Phase 1 failure can be fixed only in `buildspec.yml` | A fix would break Requirement 1.4 | Record the evidence; push nothing more; stop and report (Requirement 19.10, R8) |
| The local gate fails after a Sync | Commits from `origin/dev` broke a package | This spec's code: fix on `dev` (R8). Another spec's code: stop and report (Requirement 19.12) |
| Rollback after promotion | Owner reverts on `dev` and promotes | Owner action; this spec rewrites no pushed history |

## Security considerations

- **Fail closed.** The Phase 1 gate turns the Lambda tests, including the ingress guard, origin protection, rate limiter, and auth suites, into a deploy blocker. The registry being unreachable fails the audit gates; that is accepted (PLAN.md Section 8).
- **Supply chain.** Dev tools run with the Build and PostDeploy roles' credentials. Exact pins in the three test packages, lockfile installs, `--ignore-scripts` outside the Lambda loops, the all-scope critical gate with `--include=dev`, and Dependabot version updates reduce that exposure. The Lambda loops keep `npm install` and run install scripts (L17, separate issue).
- **No new trust or permission.** No IAM, template, or pipeline change. AWS calls are `list-*`, `get-*`, `describe-*`, `batch-get-*`, and Logs reads only (Requirement 18.3). `gh` is used for GET calls only.
- **Secrets.** `.env` is loaded only in AWS shells; test processes never inherit it. Values are compared inside Python from the environment and never passed on a command line; output is masked; each commit is scanned; the URL for the one request goes through `curl`'s config on stdin. No step uses `TEST_MCP_API_KEY`.
- **Disclosure.** The spec directory is published. Records use expressions and `<account-id>`, and the changelog states impact without exploit detail.

## Deviations from PLAN.md and requirements.md

| # | Source | This design | Reason |
|---|--------|-------------|--------|
| 1 | Requirement 9.2 lists the repo-checks items starting with `cd` | An `echo "--- Testing Repository Checks ---"` header comes first, and comment lines sit between items | Matches the other blocks' log headers; the Guard test matches the `cd` line, not the header |
| 2 | Requirement 19.4 | An `origin/test` ancestor check after the Sync, and the Sync also before the first commit of a series | Stops before anything is pushed when `test` has commits `dev` lacks, which `git merge --ff-only dev` would refuse anyway; a Sync before the first commit keeps the common case a fast-forward |
| 3 | Requirement 6.2 had four dispositions | Five dispositions (OD6: covered, new real test, moved, handed off, dropped). A failing skipped test that fits none of them still stops the run | Task 8.4 found three failing tests with no real-code coverage (U1, U2, U3); the owner chose real tests for the two whose behavior exists and a handoff for the third |
| 4 | Requirement 1.6 forbids only Revive files in window commits | The `postdeploy-scripts` lint fixes also wait for revive (C6) | Their check is that revive's suites, which run `01` to `04`, pass unchanged; those suites do not exist before revive is finished |
| 5 | PLAN.md Section 6.8 names the CDN check as a skill step | A paragraph at the end of step 2, not a new numbered step | Keeps the step numbers that `release-process.md` and Requirement 14.3 refer to ("step 4") |

Requirements corrected while writing this design (recorded in requirements.md, "Differences from PLAN.md found in the code"): `--include=dev` on the all-scope audits, the verifier's `lint` script, the token-boundary skip match, and the file-system walk.

## Requirement traceability

| Requirement | Design section | Verification |
|-------------|----------------|--------------|
| 1 Phases and commit rules | 1.4, 1.5 step 5a, Gate between the phases, 3.15, R4, R8, R9 | Commit check in R4; R4 Phase 1 `buildspec.yml` check (1.4, OD4); no Phase 1 Fix commit to `buildspec.yml` and a green push 1 does not end Phase 1 (1.4, 1.5, OD5); revive-finished check |
| 2 Phase 1 test fixes | 1.1 | Local baseline; push 2 |
| 3 Build-loop gate | 1.2 | 1.2 checks; push 1; G5 |
| 4 Probe and revert | 1.3, 1.5 (step 5a for 4.8), R8, R9 | Push 1 and push 2 criteria; green push 1 record and stop (4.8, OD5) |
| 5 Remove dead files | 3.1 | Evidence in the record; counts |
| 6 Coverage map | 3.2 | Map in the record |
| 7 `*.jest.mjs` discovery | 3.3 | Counts; discovery probe; G4 |
| 8 Rename | 3.4 | `git grep`; skill-format test |
| 9 Build entries | 3.5 | Phase 3 Build lines; G2, G5, G8 |
| 10 Lint | 3.6 | `npm run lint` in 12 packages; postdeploy-scripts listing |
| 11 PostDeploy blocks | 3.7 | Verifier and revive tests; revive-block deletion check; Phase 3 PostDeploy lines |
| 12 Audit policy | 3.5, 3.8 | Local critical gate; G5; Phase 3 lines |
| 13 Dependabot | 3.9 | G1, G7; R10 |
| 14 CDN check | 3.10 | Skill-format test; a dry run of the commands |
| 15 Guard test | 3.11 | Fixtures; mutation checks; repository run |
| 16 Login test | 3.12 | 12 behaviors; navigation control |
| 17 Documentation | 3.13 | Markdown checks; docs search |
| 18 Authority and secrets | R0, R1, R4, Security considerations | Scan output per commit |
| 19 Verification loop | R2 to R9 | Record; R4 Phase 1 `buildspec.yml` check for 19.4; R8 and R9 green-push-1 stop for 19.10 and 19.11 (OD5) |
| 20 Dependabot limits | R10 | Record |
| 21 Record and manual checks | R11 | Record; green-push-1 record and owner check (21.2, 21.4, OD5) |
| 22 Changelog | 3.14 | Final-task checklist |
| 23 Out of scope | What is not designed here | `git diff --cached --name-only` per commit |

## Implementation order

1. Phase 1: baseline (1.5 step 1), Gate commit, Probe commit, push 1 and its check, Revert commit, push 2 and its check, Record commit pushed to `dev`.
2. Revive window: C1 to C5, committed locally on `dev`, nothing pushed (Gate between the phases, OD2).
3. Gate: check that revive is finished; if not, stop with a report. Then the Sync (R4), the local gate if `dev` changed, and a record of what revive delivered.
4. C6 to C8 against revive's result, each after its checks.
5. Full local gate, Phase 3 push, checks, stage health.
6. C9: changelog, Phase 3 record, `tasks.md`, pushed to `dev` only.

## Owner decisions applied

The two open points raised with the first version of this design were answered on 2026-12-11 and are recorded in requirements.md: OD2 (answer D1 = A, revive's O1 merge rule for this spec's pushes; Gate between the phases, 3.15, R4) and OD3 (answer D2 = A, the repo-checks entry before the Function loop; 3.5, 3.11).

A later open point, what to do when a Phase 1 Sync brings in a change to `buildspec.yml`, was answered the same day with option B and is recorded in requirements.md as OD4: no merge and no push, record the incoming commit SHAs and paths only, stop and report (Requirement 1.4; this design's sections 1.4 and 1.5 step 4, R4, R9, and Error Handling).

A last open point, what to do when Phase 1 push 1 comes back green, was answered the same day with option A and is recorded in requirements.md as OD5: a green push 1 is a stop-and-report condition, not a Fix push. The agent records the run (execution ID, build UUID, statuses, the relevant log lines, no `.env` value), pushes nothing more, makes no Revert commit, reverts nothing, does not edit `buildspec.yml`, and stops for the owner. Requirement 1.4 stays as worded (Requirements 1.5, 4.8, 19.9, 19.10, 21.2, 21.4; this design's sections 1.4 and 1.5 step 5a, R8, R9, R11, Error Handling, and traceability). No open point remains from the first design.

The stop at task 8.4 (three failing skipped tests with no real-code coverage) was answered with OD6: real tests for U1 and U2, a handoff of U3 to `0-0-8-check-bucket-access-tag`, and the dispositions of 3.2 (Requirements 6.2 to 6.7, 23.4; this design's sections 3.2, 3.3, 3.15 and Deviations row 3).
