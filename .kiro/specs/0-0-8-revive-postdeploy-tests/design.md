# Design Document

## Overview

This design makes `application-infrastructure/tests/postdeploy` a self-contained ESM Jest package, runs it in the PostDeploy `pre_build` phase after the verifier's tests, re-aims the three stale tests, and replaces the seven copy-based suites with suites that run the real post-deploy scripts in a temporary root with stub `aws` and `pandoc` commands. An agent then proves the new step on the `test` stage with one red pipeline run and one green run, without the owner.

[requirements.md](requirements.md) says what must be true and is the source of truth. [PLAN.md](PLAN.md) holds the evidence and the locked decisions D1 to D16; O1, O2, P1, P2, and P3 are the owner's answers recorded in requirements.md. This document says exactly which files change, what each new file contains, how each step is checked, and the procedure the agent follows on the `test` stage.

### Design principles

1. **The scripts are tested as they run.** Each real-script test runs `bash <script>` from a repository-shaped root, like the buildspec does. No script or helper is edited (D9, Requirement 4.8).
2. **A test cannot reach AWS.** The child environment is built from an allowlist, the stub directory is first on `PATH`, a resolution check fails closed if `aws` is not the stub, and every test asserts the stub log (Requirement 3).
3. **One package, one pattern.** After push 2 every suite is `*.jest.mjs`, found by one `testMatch`, with the same pins and Jest invocation as `tests/postdeploy-verify` (D6, D8).
4. **The pipeline proves the gate.** Push 1 is red for a known reason, push 2 is green (D13).
5. **Values stay in the shell.** `.env` values are read from the environment by the commands that need them, are never printed, and are scanned for before every commit (D3, O2).

### What is not designed here

Lint, `npm audit`, `--ignore-scripts`, Dependabot, and marker comments for the Package, `docs/developer/testing.md`, `tests/kiro-skills`, and Lambda tests (D1, D16; owned by `0-0-8-prune-tests-and-ensure-automation`). Promotion to `beta` and `main` (owner only). No AWS resource, template, IAM, or pipeline change.

### Re-check at design time (2026-12-11, `dev` at `6714bc0`)

| Check | Result |
|-------|--------|
| Branches | `dev` and `origin/dev` at `6714bc0`; `origin/test` at `02b0b9a` |
| Baseline (ISSUE.md Reproduce) | `Test Suites: 2 failed, 23 passed, 25 total`, `Tests: 3 failed, 116 passed, 119 total`, 3.6 s; failing titles match Requirement 2.1 |
| Prune phase 1 | Not on `origin/test`: `git log origin/test -- application-infrastructure/buildspec.yml` has no `0-0-8-prune-tests-and-ensure-automation:` commit. The order check (Requirement 9) would fail today. The prune spec has PLAN.md and requirements.md, no tasks.md |
| `buildspec-postdeploy.yml` | `pre_build` at 43-68; verifier block 62-68, ending `cd "$CODEBUILD_SRC_DIR"` at 68; `build` at 70-100 |
| Verifier buildspec tests | `buildspec-and-wrapper-tests.jest.mjs`: `describe('post-deploy buildspec …')` 52-118 (install order 81-96, tests and last `cd` 97-110, not in `build` 111-117); Wrapper checks 148-231 |
| Scripts | `set -euo pipefail` at line 2 and `LOG_PREFIX` at line 5 in all five; `ERROR:` lines 9, 4, 1, 4, 0 in `01` to `05`; `05-verify-deployment.sh:19` "The Verifier owns the WARN and ERROR lines" |
| `03` GNU tools | `sed -i '0,/^# /{/^# /d}'` at line 93, `grep -oP` at line 144; README rewrite `-e` line at 122 |
| `01`, `04` | `01:27` stack name, `01:32-76` three `aws` calls; `04:85-101` two `describe-stack-resource` calls, `04:148` `aws s3 sync … --delete` |
| Landing page | `public/index.html:7` `<link rel="stylesheet" href="../css/index.css">`; inline scripts at 115 and 118. As a URL from `/index.html`, the href is `/css/index.css`, which exists as `public/css/index.css`. As a file path from `public/`, it would be `src/static/css/index.css`, which does not exist |
| `settings.json` | `beta` and `prod` each override only `domain` |
| Verifier pins | `@jest/globals` and `jest` 30.5.2, `fast-check` 4.10.2, `js-yaml` 4.3.2, `ajv` 8.20.0, `ajv-formats` 3.0.1; `minimatch` override `^11.0.12` in all 11 `package.json` files that set it |
| Docs | `ARCHITECTURE.md:928-930`; `docs/admin-ops/post-deploy-verification.md:134`; `docs/developer/release-process.md:43`, `:140` ("Eleven"), `:144`; `.kiro/skills/prepare-release/SKILL.md:35` |
| `CHANGELOG.md` | Only `## v0.0.8 (unreleased)` is unreleased (line 8); `### Changed` exists at line 19 |
| Local tools | Node v24.15.0, npm 12.2.0, GNU sed 4.9, `grep -P` works, `jq`, `curl`, `python3`, AWS CLI v2 at `/usr/local/bin/aws`; no `pandoc` (the stub is required locally) |
| `.env` | The 12 names in the glossary of requirements.md. `NETWORK_STACK_NAME` is empty. Values were not printed |
| Stub prototype | The stubs in component 3.3 and the environment in 3.5 (before P2 added `AWS_EC2_METADATA_DISABLED`), tried by hand in a temporary root outside the repository (then removed): `01` to `04` exit 0 with the `FAKE` values; the stub log shows exactly the calls in 3.6; `03` rewrote `amazon-q.md` and `README.md#x` links, kept the second H1, injected the breadcrumb (title via `grep -P`) and footer; `04` synced 14 files to the fake bucket with `--delete`. `git status` under `application-infrastructure/` stayed clean |
| Values in the Package | `fixtures/openapi-sample.json:4` and `unit/resolve-and-render-spec.test.js:119` contain the stage prefix (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-WebApi`). No other value on the scan list (Requirement 11.6) is in the Package or the files this spec edits |

## Architecture

### PostDeploy build after the change

```mermaid
flowchart TD
    I[install: Node, Pandoc] --> S[pre_build: src/static<br/>npm install, tests, audit]
    S --> V[pre_build: tests/postdeploy-verify<br/>npm ci --include=dev, tests]
    V --> P[pre_build: tests/postdeploy NEW<br/>npm ci --include=dev, tests]
    P --> B[build: scripts 01 to 05]
    P -- any failing test --> F[PRE_BUILD FAILED<br/>build phase skipped, site not synced, 05 not run]
```

Each list item in `pre_build` is its own command, so a failing `NODE_ENV=test npm test` fails the phase and CodeBuild skips `build` (CodeBuild buildspec reference; to be observed on this project by push 1, PLAN.md R1).

### A real-script test

```mermaid
sequenceDiagram
    participant J as Jest test
    participant H as run-script.mjs
    participant T as temp root (repo/ + stub/)
    participant B as bash script (01 to 04)
    participant S as stub aws / pandoc
    J->>H: createSandbox({ docs, staging })
    H->>T: mkdtemp, symlink application-infrastructure, fixtures, stubs, node symlink
    H->>H: resolution check: aws, pandoc, node resolve to stub/
    J->>H: runScript(sandbox, '04-…sh', vars)
    H->>B: execFileSync('bash', [script], { cwd: repo, env: allowlist, timeout })
    B->>S: aws cloudformation …, aws s3 sync … (stub answers, logs args)
    B-->>H: status, stdout, stderr
    H-->>J: result + stub calls + output files
    J->>J: assert outputs and stub calls
    J->>H: removeSandbox (afterEach / finally)
```

### Push sequence

```mermaid
sequenceDiagram
    participant D as dev (local)
    participant OD as origin/dev
    participant OT as origin/test
    participant CP as test pipeline
    D->>D: C1 push 1 contents, local gate
    D->>D: order check (prune phase 1 finished)
    D->>OD: push dev
    D->>OT: test fast-forwards to dev, push
    OT->>CP: run 1, expected PostDeploy PRE_BUILD FAILED
    D->>D: C2, C3 push 2 contents, local gate, mutations
    D->>OD: push dev
    D->>OT: fast-forward, push
    OT->>CP: run 2, expected Succeeded
    CP-->>D: read-only checks, HTTP, one unkeyed MCP request
    D->>OD: final commit (record, changelog, spec docs), dev only
```

If the order check fails, nothing is pushed: C2 and C3 are committed on the local branch `revive-push2`, started at C1, and the run stops. A later run makes push 1 from `dev`, merges `revive-push2` into `dev` after the red run, and continues with push 2 (P1, runbook R1a and R10a).

## Conventions used in every step

- Paths are relative to the repository root. `PKG=application-infrastructure/tests/postdeploy`, `VER=application-infrastructure/tests/postdeploy-verify`, `SCRIPTS=application-infrastructure/postdeploy-scripts`.
- New code uses 2-space indentation, single quotes, semicolons, JSDoc on every export and helper, and `// >!` on security controls (lint spec style and secure-coding steering).
- New suite names follow the naming steering: `*-tests.jest.mjs` and `*-property-tests.jest.mjs`.
- Jest is always called through its binary from a shell under `timeout 300s`. No test calls `npm test` or starts a test runner. Before and after each run, `ps aux | grep -E "jest" | grep -v grep` is checked; other agents' processes are left alone.
- Commit messages start with `0-0-8-revive-postdeploy-tests:`. Files are staged by explicit path.

## Components and Interfaces

### 1. Package files (Requirements 1, 13.1)

#### 1.1 Push 1: interim CommonJS form

`$PKG/package.json`:

```json
{
  "name": "postdeploy-tests",
  "version": "0.0.1",
  "private": true,
  "description": "Post-deployment static generation tests",
  "scripts": {
    "test": "node ./node_modules/jest/bin/jest.js --config jest.config.js"
  },
  "devDependencies": {
    "@jest/globals": "30.5.2",
    "fast-check": "4.10.2",
    "jest": "30.5.2",
    "js-yaml": "4.3.2"
  },
  "overrides": {
    "minimatch": "^11.0.12"
  }
}
```

The versions are those in `$VER/package.json` when the change is made; re-read them first. No `"type"` field, so the CommonJS suites still load. `@jest/globals` is pinned now so push 2 does not change the dependency set or the lockfile.

`$PKG/jest.config.js`:

```javascript
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/*.property.test.js', '**/*.test.js'],
  rootDir: '.'
};
```

`modulePaths` and the `path` import are removed; `testMatch` is unchanged. Jest's default `testPathIgnorePatterns` already skips `node_modules`.

Lockfile: in `$PKG`, run `npm install` once (creates `package-lock.json`, lockfile version 3), then `rm -rf node_modules && npm ci --include=dev` to prove the lockfile installs. `node_modules/` is ignored by the root `.gitignore:17`.

#### 1.2 Push 2: final ESM form

`$PKG/package.json` differs from 1.1 only in two places:

```json
  "type": "module",
  "scripts": {
    "test": "node --experimental-vm-modules ./node_modules/jest/bin/jest.js"
  },
```

`"type"` goes after `"description"`, as in `$VER/package.json`. The lockfile does not change (npm does not record `type` or `scripts` in it); `npm ci --include=dev` must still pass.

`$PKG/jest.config.js`, identical to the verifier's:

```javascript
export default {
  testEnvironment: 'node',
  testMatch: ['**/*.jest.mjs'],
  testPathIgnorePatterns: ['/node_modules/'],
  transform: {}
};
```

No other config file. The scripts' CommonJS helpers stay CommonJS: no `package.json` exists above `postdeploy-scripts/`, so Node treats them as CommonJS.

### 2. Helper loader (Requirement 5.2)

New `$PKG/helpers/load-helpers.mjs`, modeled on `$VER/helpers/load-verifier.mjs`:

```javascript
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/** Absolute path of a file under application-infrastructure/. */
export const infraPath = (relative) =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

/**
 * Load a CommonJS helper from postdeploy-scripts/ without changing it.
 *
 * @param {'apply-settings'|'settings-loader'|'docs-nav-helpers'} name - Helper file name without .js
 * @returns {Object} The helper's module.exports
 */
export function loadHelper(name) {
  return require(infraPath(`postdeploy-scripts/${name}.js`));
}

/**
 * Read src/static/settings.json.
 *
 * @returns {Object} Parsed settings
 */
export function readSettings() {
  return JSON.parse(fs.readFileSync(infraPath('src/static/settings.json'), 'utf8'));
}
```

Requiring `apply-settings.js` has no side effect; its CLI runs only under `require.main === module` (`apply-settings.js:179`).

### 3. Run helper and stubs (Requirement 3)

New `$PKG/helpers/run-script.mjs`. It is not a suite (`*.mjs`, not `*.jest.mjs`).

#### 3.1 Header comment

```javascript
/**
 * Run helper for the post-deploy script tests.
 *
 * Runs a real script from postdeploy-scripts/ in a temporary root that looks like the
 * repository (application-infrastructure/ is a symlink to the real directory), with stub
 * `aws` and `pandoc` commands first on PATH and an environment built from an allowlist.
 * The scripts are not changed.
 *
 * Linux only: 03-generate-markdown-docs.sh uses GNU sed (`sed -i '0,/re/'`, line 93) and
 * `grep -P` (line 144). The suites run in CodeBuild and on Linux workstations; on macOS
 * the 03 tests fail.
 *
 * No network, no AWS, no .env: the helper never reads process.env for the child.
 *
 * Validates: 0-0-8-revive-postdeploy-tests Requirements 3.1 to 3.9
 */
```

#### 3.2 Exports

| Export | Signature | Behavior |
|--------|-----------|----------|
| `INFRA_DIR`, `SCRIPTS_DIR`, `FIXTURES_DIR` | `string` | Absolute paths of `application-infrastructure/`, `postdeploy-scripts/`, `$PKG/fixtures/` |
| `FAKE` | frozen object | `PREFIX: 'fakeprefix'`, `PROJECT_ID: 'fake-project'`, `STAGE_ID: 'fakestage'`, `S3_STATIC_HOST_BUCKET: 'fake-static-bucket-not-real'`, `AWS_REGION: 'xx-fake-1'`, `STUB_REST_API_ID: 'fakeapi0001'`, `STUB_API_STAGE_NAME: 'fakebase'`, `STUB_USER_POOL_ID: 'xx-fake-1_FakePool0'`, `STUB_CLIENT_ID: 'fakeclientid0001'` |
| `createSandbox(options)` | `({ docs?, staging?, files? }) => Sandbox` | Creates `root = mkdtempSync(join(os.tmpdir(), 'postdeploy-run-'))` with `root/repo` (cwd of the script), `root/stub` (Stub directory), and `root/stub-calls.log` (Stub log, created empty). Symlinks `repo/application-infrastructure` to `INFRA_DIR`. Writes `docs` under `repo/docs/end-user/`, `staging` under `repo/build/staging/`, `files` anywhere under `repo/`. A value is file text or `{ copyFrom: absolutePath }`. Writes the stubs (3.3) and runs the resolution check (3.4). Returns `{ root, repoDir, stubDir, stubLog }` |
| `buildEnv(sandbox, variables)` | `(Sandbox, Object.<string,string>) => Object` | The child environment (3.5) |
| `runScript(sandbox, scriptName, variables, options)` | `(Sandbox, string, Object, { timeout? }) => Result` | Validates `scriptName` against `/^[0-9]{2}-[a-z0-9-]+\.sh$/` and that the file exists in `SCRIPTS_DIR`. Runs `execFileSync('bash', [\`application-infrastructure/postdeploy-scripts/${scriptName}\`], { cwd: repoDir, env: buildEnv(...), encoding: 'utf8', stdio: 'pipe', timeout })` with `timeout` at most 30 000 ms (default 30 000). A non-zero exit is returned, not thrown; a timeout or signal is rethrown. Returns `{ status, stdout, stderr, calls: readStubLog(sandbox), files: listFiles(repoDir) }` |
| `readStubLog(sandbox)` | `=> Array.<{ program, args }>` | Parses the Stub log (3.3) |
| `listFiles(dir)` | `=> string[]` | Sorted POSIX relative paths of regular files under `dir`. Walks with `lstatSync` and skips symlinks, so it never enters the real `application-infrastructure` |
| `hashFiles(dir)` | `=> Map.<string,string>` | SHA-256 (`node:crypto`) of each file from `listFiles` |
| `removeSandbox(sandbox)` | `=> void` | `fs.rmSync(root, { recursive: true, force: true })` |
| `withSandbox(options, fn)` | `=> any` | `createSandbox`, `fn(sandbox)`, `removeSandbox` in `finally`. Used inside fast-check properties |

Paths in `docs`, `staging`, and `files` are checked with `path.relative` to stay inside `repo/`; a path that escapes throws (`// >!` comment).

`// >!` on `removeSandbox`: `rmSync` unlinks the `application-infrastructure` symlink and does not follow it, so the real directory is never removed. Suites call `removeSandbox` in `afterEach`, `afterAll`, or `withSandbox`'s `finally`, so a failing test still cleans up (Requirement 3.2).

#### 3.3 Stubs

Both stubs are bash scripts written with mode `0o755`. Each appends one line per call to `$STUB_LOG`: the program name and each argument, each followed by the ASCII unit separator `\x1f`. `readStubLog` splits lines on `\n` and fields on `\x1f`.

`stub/aws`:

```bash
#!/bin/bash
# Test stub for the AWS CLI (tests/postdeploy). It never calls AWS.
# >! Logs every call so the test can prove the stub, not the real CLI, ran
{ printf 'aws\x1f'; for a in "$@"; do printf '%s\x1f' "$a"; done; printf '\n'; } >> "${STUB_LOG:?}"
case "$1 $2" in
  "cloudformation describe-stack-resource")
    case " $* " in
      *" --logical-resource-id WebApi "*) printf '%s\n' "${STUB_REST_API_ID:?}" ;;
      *" --logical-resource-id CognitoUserPool "*) printf '%s\n' "${STUB_USER_POOL_ID:?}" ;;
      *" --logical-resource-id CognitoUserPoolClient "*) printf '%s\n' "${STUB_CLIENT_ID:?}" ;;
      *) echo "stub aws: unexpected logical resource id" >&2; exit 99 ;;
    esac
    ;;
  "cloudformation describe-stacks") printf '%s\n' "${STUB_API_STAGE_NAME:?}" ;;
  "apigateway get-export") cp "${STUB_EXPORT_FILE:?}" "${@: -1}" ;;
  "s3 sync") exit "${STUB_S3_SYNC_EXIT:-0}" ;;
  *) echo "stub aws: unexpected call: $1 $2" >&2; exit 99 ;;
esac
```

The trailing space in each `--logical-resource-id` pattern keeps `CognitoUserPool` from matching `CognitoUserPoolClient`. An unknown call exits 99, which fails the script under `set -e` and so fails the test.

`stub/pandoc`:

```bash
#!/bin/bash
# Test stub for pandoc (tests/postdeploy): wraps the input in a minimal HTML page.
{ printf 'pandoc\x1f'; for a in "$@"; do printf '%s\x1f' "$a"; done; printf '\n'; } >> "${STUB_LOG:?}"
input="" output="" title=""
while (($#)); do
  case "$1" in
    --output) output="$2"; shift 2 ;;
    --metadata) title="${2#title=}"; shift 2 ;;
    --to) shift 2 ;;
    --*) shift ;;
    *) input="$1"; shift ;;
  esac
done
[[ -n "${input}" && -n "${output}" ]] || { echo "stub pandoc: missing input or --output" >&2; exit 99; }
{ printf '<html><head><title>%s</title></head><body>\n' "${title}"; cat "${input}"; printf '</body></html>\n'; } > "${output}"
```

`03` calls `pandoc <md> --standalone --css=/docs/css/style.css --metadata title=<title> --to html5 --output <file>` (`03:97-102`). The stub copies the Markdown into the body verbatim, so fixtures write links as inline HTML (`<a href="README.md">`) to exercise the real `sed` passes. The real Pandoc runs in the green pipeline run.

`stub/node` is `symlinkSync(process.execPath, …)`, so `02` and `04` run `resolve-and-render-spec.js` and `apply-settings.js` with the same Node as Jest, and the directory of the real `node` is not on `PATH`.

#### 3.4 Resolution check

`createSandbox` runs `execFileSync('bash', ['-c', 'command -v aws; command -v pandoc; command -v node'], { env: buildEnv(sandbox, {}), timeout: 10000 })` and throws unless the three lines equal `stub/aws`, `stub/pandoc`, and `stub/node`. `// >!`: even if `/usr/bin` holds an `aws` binary, this proves the stub comes first before any script runs.

#### 3.5 Child environment

```javascript
// >! Built from an allowlist. process.env is never read or spread, so CodeBuild's container
// >! credentials (AWS_CONTAINER_CREDENTIALS_RELATIVE_URI) and the real S3_STATIC_HOST_BUCKET
// >! cannot reach a script.
const env = {
  // >! Stub directory first; /usr/local/bin (where the real aws CLI usually is) is not on PATH
  PATH: `${sandbox.stubDir}:/usr/bin:/bin`,
  HOME: sandbox.root,
  LC_ALL: 'C',
  // >! The only AWS_* variables: a fake region, no config or credentials file, and
  // >! no instance metadata fallback, so a real AWS CLI could find no credentials (P2)
  AWS_REGION: FAKE.AWS_REGION,
  AWS_CONFIG_FILE: '/dev/null',
  AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
  AWS_EC2_METADATA_DISABLED: 'true',
  STUB_LOG: sandbox.stubLog,
  STUB_EXPORT_FILE: path.join(FIXTURES_DIR, 'openapi-sample.json')
};
```

Callers add only `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `S3_STATIC_HOST_BUCKET`, `PUBLIC_DOC_DIRS`, or names matching `/^STUB_[A-Z0-9_]+$/`, with string values. Any other name, including any `AWS_*`, throws `run-script: variable not allowed: <name>`.

#### 3.6 Expected stub calls (Requirement 3.6)

Exported as `expectedCalls(script, variables)` and asserted with `toEqual` on `{ program, args }` arrays, so a missing or extra call fails:

| Script | Calls (in order) |
|--------|------------------|
| `01` | `aws cloudformation describe-stack-resource --stack-name ${P}-${J}-${S}-application --logical-resource-id WebApi --query StackResourceDetail.PhysicalResourceId --output text`; `aws cloudformation describe-stacks --stack-name … --query Stacks[0].Parameters[?ParameterKey=='ApiPathBase'].ParameterValue --output text`; `aws apigateway get-export --rest-api-id fakeapi0001 --stage-name fakebase --export-type oas30 --accepts application/json build/staging/api-spec/openapi.json` |
| `02` | none |
| `03` | one `pandoc` call per `.md` file, no `aws` call |
| `04` | `aws cloudformation describe-stack-resource … CognitoUserPool …`; the same for `CognitoUserPoolClient`; `aws s3 sync build/final s3://${S3_STATIC_HOST_BUCKET}/${STAGE_ID}/public/ --delete` (fake values) |

### 4. Suite layout after push 2 (Requirements 2, 4, 5, 6, 8.1)

24 suites: 9 converted property suites, 7 converted unit suites, 7 rewritten suites, and 1 new security suite. Two suites are deleted.

| Old file | New file | Kind | Spawns | Runs | Per-test timeout |
|----------|----------|------|--------|------|------------------|
| `property/apigw-url-preserved.property.test.js` | `property/apigw-url-preserved-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/apigw-url-replacement.property.test.js` | `property/apigw-url-replacement-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/breadcrumb-dir-name.property.test.js` | `property/breadcrumb-dir-name-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/breadcrumb-footer-position.property.test.js` | `property/breadcrumb-footer-position-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/breadcrumb-index-page.property.test.js` | `property/breadcrumb-index-page-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/breadcrumb-sub-page.property.test.js` | `property/breadcrumb-sub-page-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/settings-merge.property.test.js` | `property/settings-merge-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/token-replacement.property.test.js` | `property/token-replacement-property-tests.jest.mjs` | Converted | No | 100 | default |
| `property/unresolved-tokens.property.test.js` | `property/unresolved-tokens-property-tests.jest.mjs` | Converted | No | 100 | default |
| `unit/apply-settings.test.js` | `unit/apply-settings-tests.jest.mjs` | Converted | `node` | n/a | 30 s |
| `unit/breadcrumb-footer-css.test.js` | `unit/breadcrumb-footer-css-tests.jest.mjs` | Converted | No | n/a | default |
| `unit/buildspec-structure.test.js` | `unit/buildspec-structure-tests.jest.mjs` | Converted + Req 8.1 | No | n/a | default |
| `unit/error-handling.test.js` | `unit/error-handling-tests.jest.mjs` | Converted + Req 6 | `bash -n` | n/a | 30 s |
| `unit/landing-page.test.js` | `unit/landing-page-tests.jest.mjs` | Converted + Req 2 | No | n/a | default |
| `unit/resolve-and-render-spec.test.js` | `unit/resolve-and-render-spec-tests.jest.mjs` | Converted | `node` | n/a | 30 s |
| `unit/settings-loader.test.js` | `unit/settings-loader-tests.jest.mjs` | Converted + Req 2 | No | n/a | default |
| `property/stack-name-derivation.property.test.js` | `property/stack-name-derivation-property-tests.jest.mjs` | Rewritten, runs `01` | `bash` | 10 | 120 s |
| `property/output-isolation.property.test.js` | `property/output-isolation-property-tests.jest.mjs` | Rewritten, runs `02`, `03` | `bash` | 5 | 120 s |
| `property/path-mapping.property.test.js` | `property/path-mapping-property-tests.jest.mjs` | Rewritten, runs `03` | `bash` | 10 | 120 s |
| `property/directory-filtering.property.test.js` | `property/directory-filtering-property-tests.jest.mjs` | Rewritten, runs `03` | `bash` | 10 | 120 s |
| `property/consolidation.property.test.js` | `property/consolidation-property-tests.jest.mjs` | Rewritten, runs `04` | `bash` | 5 | 120 s |
| `unit/link-rewriting.test.js` | `unit/link-rewriting-tests.jest.mjs` | Rewritten, runs `03` once | `bash` | n/a | 120 s (`beforeAll`) |
| `unit/duplicate-h1-removal.test.js` | `unit/duplicate-h1-removal-tests.jest.mjs` | Rewritten, runs `03` once | `bash` | n/a | 120 s (`beforeAll`) |
| (new) | `unit/run-script-security-tests.jest.mjs` | New, Req 3.7 | `bash` | n/a | 120 s |
| `property/script-tag-case-bug.property.test.js` | deleted | | | | |
| `property/script-tag-case-preservation.property.test.js` | deleted | | | | |

Every spawn passes `timeout` of at most 30 000 ms. Spawning property suites pass `{ numRuns }` at most 10 and, when `FC_SEED` is set in the Jest process, `seed: Number(process.env.FC_SEED)`, so a failure that fast-check reports with its seed can be replayed. `FC_SEED` is not a `.env` variable and never reaches a child. Generated names use safe alphabets (`fc.stringMatching(/^[a-z][a-z0-9-]{0,10}[a-z0-9]$/)`, filtered against names already in `public/`, such as `api` and `rate-limits`) because `03` passes directory names and titles into `sed` replacement text.

#### 4.1 Conversion rules for the 16 converted suites (Requirement 5)

- `require('fs')` and the like become `import fs from 'node:fs'`; `__dirname` paths become `fileURLToPath(new URL('…', import.meta.url))`; Jest globals come from `import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from '@jest/globals'`; `fast-check` is `import fc from 'fast-check'`; `js-yaml` is `import { load as loadYaml } from 'js-yaml'`.
- Helpers come from `loadHelper()` and settings from `readSettings()` (component 2).
- Every `describe`, `it`, and `expect` line keeps its text, except:
  - the changes in Requirement 2 (component 4.2);
  - `resolve-and-render-spec` line 119: the expected title becomes `` `<title>${FIXTURE_TITLE}</title>` `` with `const FIXTURE_TITLE = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')).info.title;`. The assertion checks the same value, and the new file holds no name built from `.env` values (Requirement 5.1, O2). The fixture is not edited.
- `unit/apply-settings` CLI test (`apply-settings.test.js:106`) has no timeout today; the converted call gets `timeout: 15000`. Its target directory `/tmp` becomes a `mkdtempSync` directory removed in `afterAll`, so the CLI could never rewrite `.html` or `.json` files in the shared `/tmp`. The assertion (`toThrow()`) is unchanged.
- Existing `numRuns: 100` stays in the non-spawning property suites (Requirement 5.3).
- Requirement 5.4: before deleting each old file, run it alone with the interim config and `--json` and record `numTotalTests`; record the same number for the new file from the final config. Both counts go into the Record's conversion table.

#### 4.2 Stale tests (Requirement 2)

`unit/landing-page-tests.jest.mjs` keeps all eight test titles. Two bodies change:

```javascript
it('should not reference any JavaScript framework or external JS files', () => {
  // >! External scripts are not allowed on the landing page; inline scripts are
  // >! (the copyright year and the chat animation). Pinned CDN scripts on other pages
  // >! are covered by src/static/tests/external-scripts-pinned.jest.mjs.
  expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
  expect(html.toLowerCase()).not.toMatch(/react/);
  expect(html.toLowerCase()).not.toMatch(/angular/);
  expect(html.toLowerCase()).not.toMatch(/vue\.js/);
});

it('should link stylesheets that exist under public/', () => {
  const tags = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
    .filter((tag) => /\brel\s*=\s*["']?stylesheet["']?/i.test(tag));
  expect(tags.length).toBeGreaterThan(0);
  for (const tag of tags) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    expect(href).toBeDefined();
    // Resolve as the browser does from /index.html: ../css/index.css is /css/index.css
    const url = new URL(href, 'https://landing.invalid/index.html');
    expect(url.host).toBe('landing.invalid');
    expect(fs.existsSync(path.join(PUBLIC_DIR, decodeURIComponent(url.pathname)))).toBe(true);
  }
});
```

The second test replaces "should use inline CSS (style tag in head)". URL resolution is required: resolving `../css/index.css` as a file path from `public/` points outside it (Re-check table).

`unit/settings-loader-tests.jest.mjs`, beta test:

```javascript
it('should merge default values with beta overrides for beta stage', () => {
  const result = loadSettings(settingsData, 'beta');
  expect(result).toEqual({ ...settingsData.default, ...settingsData.beta });
});
```

`index.html`, `settings.json`, and `settings-loader.js` are not changed (Requirement 2.5).

#### 4.3 Real-script suites (Requirement 4)

Each test that runs a script asserts its stub calls (component 3.6). Suite headers carry `Validates:` lines naming the requirement numbers.

| Suite | Tests |
|-------|-------|
| `stack-name-derivation` | (1) Property, 10 runs: generated `PREFIX`, `PROJECT_ID`, `STAGE_ID` (`/^[a-z][a-z0-9]{0,7}$/`, `/^[a-z][a-z0-9-]{0,10}[a-z0-9]$/`, `/^[a-z][a-z0-9]{0,7}$/`); run `01`; exit 0; both `cloudformation` calls carry `--stack-name ${P}-${J}-${S}-application`; `build/staging/api-spec/env.sh` equals `export REST_API_ID="fakeapi0001"\nexport API_STAGE_NAME="fakebase"\n`; `openapi.json` equals the fixture. (2) Same input twice gives identical calls and `env.sh`. (3) Missing `PREFIX`: exit 1, `[01-export-api-spec] ERROR: PREFIX environment variable is not set` on stderr, no stub call |
| `output-isolation` | (1) Run `02` with the fixture as `build/staging/api-spec/openapi.json`: every new or changed file is under `build/staging/api-docs/`; no stub call. (2) Property, 5 runs: generated `docs/end-user` tree (1 to 3 dirs, 1 to 3 `.md` files each); run `03`; every new file is under `build/staging/markdown-docs/`; no file remains under `build/tmp` (`03` removes `build/tmp/markdown` but leaves the empty `build/tmp` directory); `hashFiles(repo/docs)` is equal before and after; one `pandoc` call per `.md` file. (3) After both runs, no file exists outside `build/` and `docs/` in `repo/` (the old "outside the build/ tree" test) |
| `path-mapping` | (1) Property, 10 runs: generated dir and file names; `03` writes `build/staging/markdown-docs/docs/<dir>/<name>.html`, `README.md` becomes `index.html`, no `.md` file is in the output, and `docs/css/style.css` is copied. (2) `PUBLIC_DOC_DIRS` lists a missing directory: stdout has `[03-generate-markdown-docs] WARN: Directory does not exist: docs/end-user/<missing>, skipping` and no output directory exists for it |
| `directory-filtering` | (1) Property, 10 runs: existing dirs E (including `deployment` and `maintainer`), listed dirs L (overlapping E plus missing names); output dirs equal L ∩ E, one WARN line per name in L \ E, nothing for E \ L. (2) Empty `PUBLIC_DOC_DIRS`: exit 0, the `WARN: PUBLIC_DOC_DIRS is not set or empty` line, no `build/staging/markdown-docs`, no stub call |
| `link-rewriting` | `beforeAll` runs `03` once on `docs/end-user/tools/` with `README.md` and `amazon-q.md` holding inline-HTML anchors for every case. Tests keep the 11 old titles and assert on the real output: `README.md` and `README.md#x` links become `index.html` and `index.html#x` in both quote styles; other `.md` and `.md#` links become `.html` and `.html#`; external and `#anchor` links and `.md` in prose are unchanged; `README.html` is renamed to `index.html`. Two added tests: the index page has the breadcrumb `Home → Docs → Tools`, the sub-page has `Home → Docs → Tools → <title>` from its `<title>` (exercises `grep -P`), and both end with `<footer>{{{settings.footer}}}</footer>` and the year script before `</body>` |
| `duplicate-h1-removal` | `beforeAll` runs `03` once on four fixture pages: H1 first then more H1s, H1 not on the first line, no H1, only `##` headings. Tests keep the 7 old titles: only the first `# ` line is removed from each body, later `# ` lines and `## ` lines stay, `<title>` is the first H1 text or the file name when there is none, and a page without an H1 has its body unchanged (exercises `sed -i '0,/^# /…'`) |
| `consolidation` | (1) Property, 5 runs: generated `build/staging/api-docs/docs/api/index.html`, `markdown-docs/docs/<dirs>/*.html` and `docs/css/style.css` (contents `SOURCE:<dir>:<file>`, no `{{{` tokens), `api-spec/openapi.json` (`{"openapi":"3.0.1","info":{"title":"Fake API"}}`), and `api-spec/env.sh`; run `04` with `FAKE` values; every staged file is at the same relative path in `build/final` with the same content; every file under the real `public/` exists in `build/final`; `docs/api/openapi.json` equals the staged one; stub calls as in 3.6, including `--delete` and the fake bucket. (2) No staged file is overwritten by another source (generated names exclude names under `public/`). (3) A pre-existing `build/final/stale.txt` is gone after the run |
| `run-script-security` | (1) Requirement 3.7: in `beforeEach`, save and set in `process.env` `AWS_ACCESS_KEY_ID='dummy-access-key-id-not-real'`, `AWS_SECRET_ACCESS_KEY='dummy-secret-not-real'`, `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI='/dummy/credentials'`, `S3_STATIC_HOST_BUCKET='parent-bucket-must-not-be-used'`; run `04`; the `s3 sync` call names `FAKE.S3_STATIC_HOST_BUCKET`, not the parent bucket; `execFileSync('bash', ['-c', 'env'], { env: buildEnv(sandbox, {}) })` output contains none of the four parent values, contains `AWS_EC2_METADATA_DISABLED=true`, and has no `AWS_` name other than the four allowed (`AWS_REGION`, `AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`, `AWS_EC2_METADATA_DISABLED`). `afterEach` restores each variable (delete when it was unset). (2) The resolution check passes and names `stub/`. (3) `buildEnv` throws for `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, and `HOME`. (4) No file in `$PKG` outside `node_modules`, except this suite, contains `.env`-reading code or the names `TEST_MCP_API_KEY`, `MCP_ENDPOINT`, `CLOUDFRONT_DOMAIN`, or `PIPELINE_ARN` (Requirement 3.9) |

The deleted pair (`script-tag-case-*`) gets no replacement (Requirement 4.6).

#### 4.4 Convention suite (Requirement 6)

`unit/error-handling-tests.jest.mjs`:

```javascript
// >! Glob postdeploy-scripts/[0-9][0-9]-*.sh, so a new numbered script is checked too
const SCRIPT_PATTERN = /^[0-9]{2}-.*\.sh$/;
const SCRIPTS = fs.readdirSync(SCRIPTS_DIR).filter((f) => SCRIPT_PATTERN.test(f)).sort();

/** What each script must satisfy. A script missing here fails a test (Requirement 6.5). */
const EXPECTATIONS = {
  '01-export-api-spec.sh': { hasErrorLines: true },
  '02-generate-api-docs.sh': { hasErrorLines: true },
  '03-generate-markdown-docs.sh': { hasErrorLines: true },
  '04-consolidate-and-deploy.sh': { hasErrorLines: true },
  // 05 has no ERROR: lines by design: the Verifier owns WARN and ERROR (05-verify-deployment.sh:19)
  '05-verify-deployment.sh': { hasErrorLines: false }
};
```

Tests:

- "finds at least one numbered script" (`SCRIPTS.length > 0`).
- "every numbered script is listed in the expectations table": `expect(SCRIPTS.filter((s) => !(s in EXPECTATIONS))).toEqual([])`, so the failure names the script.
- "all scripts should exist in postdeploy-scripts/" (kept): every key of `EXPECTATIONS` exists.
- `describe.each(SCRIPTS)`: "should use set -euo pipefail" (kept); "should use the correct logging prefix" with the prefix `` `[${script.replace(/\.sh$/, '')}]` ``; "has valid bash syntax (bash -n)" with `execFileSync('bash', ['-n', file], { timeout: 10000 })`; "should log ERROR messages to stderr": every `ERROR:` line contains `>&2`, and when `hasErrorLines` is true at least one exists. Nothing requires `ERROR:` lines in `05`.
- The `01` and `04` environment-variable tests are kept unchanged.

The verifier's `05` checks (`buildspec-and-wrapper-tests.jest.mjs:148-231`) are not touched.

#### 4.5 Buildspec suite (Requirement 8.1)

`unit/buildspec-structure-tests.jest.mjs` keeps its nine tests, including the five-script order and `bash -e` tests, and adds a `describe('pre_build phase')`:

```javascript
const VERIFIER_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy-verify"';
// >! Exact string: includes('tests/postdeploy') also matches the verifier's postdeploy-verify path
const POSTDEPLOY_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"';
const POSTDEPLOY_BLOCK = [POSTDEPLOY_CD, 'npm ci --include=dev', 'NODE_ENV=test npm test', 'cd "$CODEBUILD_SRC_DIR"'];
```

| Test | Assertion |
|------|-----------|
| runs the post-deploy script tests as consecutive commands | `start = preBuild.indexOf(POSTDEPLOY_CD)`, `start >= 0`, `preBuild.slice(start, start + 4)` equals `POSTDEPLOY_BLOCK` |
| runs them after the verifier's tests | `verifierCd = preBuild.indexOf(VERIFIER_CD)`; `preBuild[verifierCd + 2] === 'NODE_ENV=test npm test'`; `start > verifierCd + 2` |
| runs them last in pre_build | `start + 4 === preBuild.length` |
| labels the block for the build log | `preBuild[start - 1] === 'echo "--- Testing Post-Deploy Scripts ---"'` (the runbook finds the section by this line) |
| does not run them in build | `build` has no command equal to `POSTDEPLOY_CD` and none equal to `NODE_ENV=test npm test` |

### 5. Buildspec block (Requirement 7)

In `application-infrastructure/buildspec-postdeploy.yml`, insert after line 68 (`      - cd "$CODEBUILD_SRC_DIR"`, the end of the verifier block) and before the blank line and `  build:` at line 70:

```yaml

      # Post-deploy scripts: install pinned test dependencies and test the scripts and
      # helpers before any of them runs (NODE_ENV=production requires --include=dev)
      - echo "--- Testing Post-Deploy Scripts ---"
      - cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"
      - npm ci --include=dev
      - NODE_ENV=test npm test
      - cd "$CODEBUILD_SRC_DIR"
```

That is one blank line, two comment lines, and five list items at six spaces of indentation, the same as lines 62-68. The diff adds exactly 8 lines and removes none. Checks: `git diff --numstat` shows `8 0`; `python3 -c "import yaml; yaml.safe_load(open('application-infrastructure/buildspec-postdeploy.yml'))"` parses; the verifier's tests at 81-117 pass unchanged (the verifier's `npm ci --include=dev` is still the first in `pre_build`, its tests still follow it, and the last command is still `cd "$CODEBUILD_SRC_DIR"`). No other line of either buildspec changes.

### 6. Cross-guard in the verifier package (Requirement 8.2)

One test added to `$VER/buildspec-and-wrapper-tests.jest.mjs`, inside `describe('post-deploy buildspec (design section 10)')`, after the test at 111-117 and before the closing `});` at 118:

```javascript
  // 0-0-8-revive-postdeploy-tests: cross-guard for the tests/postdeploy block (revive D12).
  // That package cannot notice its own removal from the buildspec, so this package checks it.
  it('runs the tests/postdeploy suites after the Verifier tests, as the last pre_build block', () => {
    // >! Exact match: includes('tests/postdeploy') would also match the Verifier's own path
    const postdeployCd = preBuildCommands.indexOf(
      'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"'
    );
    const verifierInstall = preBuildCommands.findIndex((c) => c === 'npm ci --include=dev');
    expect(preBuildCommands[verifierInstall + 1]).toBe('NODE_ENV=test npm test');
    expect(postdeployCd).toBeGreaterThan(verifierInstall + 1);
    expect(preBuildCommands.slice(postdeployCd, postdeployCd + 4)).toEqual([
      'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"',
      'npm ci --include=dev',
      'NODE_ENV=test npm test',
      'cd "$CODEBUILD_SRC_DIR"'
    ]);
    expect(postdeployCd + 4).toBe(preBuildCommands.length);
  });
```

The last-block assertion is the position check the prune spec expects to keep (prune requirements 11.8). No other verifier test, `package.json`, or lockfile changes. The file's header `Validates:` line is left as it is; the comment above the test names this spec.

### 7. Documentation and release tooling (Requirement 16)

These edits are commit C3 in push 2 (Requirement 13.3, P3). After the green run, the documentation check re-reads them and confirms the no-edit files below; a wrong edit is fixed on `dev` and goes out with C4, with no push to `test`.

| File | Edit |
|------|------|
| `ARCHITECTURE.md:928` | "Two packages are installed" becomes "Three packages are installed" |
| `ARCHITECTURE.md`, after line 930 | New bullet: ``- `application-infrastructure/tests/postdeploy`: the tests for the post-deploy scripts, their Node helpers, the landing page, and this buildspec. Scripts `01` to `04` run against fixtures with stub `aws` and `pandoc` commands, and every numbered script gets convention checks. It also installs with `npm ci --include=dev`. A failing test stops the build before any script runs, so the site is not published and `05-verify-deployment.sh` does not run.`` |
| `docs/admin-ops/post-deploy-verification.md:134` | ``If a test in either test package (`tests/postdeploy-verify` or `tests/postdeploy`) fails, the build stops earlier, in `pre_build`, before any post-deploy script runs. The site is not published and `05-verify-deployment.sh` does not run for that deployment. That failure is a code problem and is unrelated to the deployed stage.`` |
| `docs/developer/release-process.md:43` | Insert `` `tests/postdeploy`, `` after `` `tests/postdeploy-verify`, `` |
| `docs/developer/release-process.md:140` | "Eleven `package.json` files" becomes "Twelve `package.json` files" (same paragraph as the row; see Deviations, item 5) |
| `docs/developer/release-process.md:144` | `` `"minimatch": "^11.0.12"` `` and ``All 12 projects with a `package.json` and lockfile: the 8 under `application-infrastructure/src/lambda/` (functions and layers), `src/static`, `tests/kiro-skills`, `tests/postdeploy-verify`, and `tests/postdeploy` ``. The "Why" text keeps "versions before 11.0.1 are affected", which names the advisory's fixed version |
| `.kiro/skills/prepare-release/SKILL.md`, after line 35 | `` | `application-infrastructure/tests/postdeploy` | `NODE_ENV=test npm test` | 300s | `` |

Checked, no edit (recorded in the Record, Requirement 16.5): `DEPLOYMENT.md` does not list PostDeploy `pre_build` steps; `docs/developer/post-deploy-verification.md` describes the verifier and `05`, not the test packages; `docs/end-user` covers the API and published docs only. Re-confirm each with `grep -n "pre_build\|postdeploy-verify\|tests/postdeploy" <file>` at implementation time. `docs/developer/testing.md` is not edited (D1).

### 8. Changelog (Requirement 17)

In the final task, repeat the version lookup: `grep -n '^## v' CHANGELOG.md | head -3` must show `## v0.0.8 (unreleased)` as the newest heading and the only `(unreleased)` one. Append under the existing `### Changed` (line 19 today), after the last entry there:

```markdown
- **`buildspec-postdeploy.yml`, `tests/postdeploy`: the PostDeploy stage tests the post-deploy scripts before running them** - The PostDeploy stage now installs and runs the `application-infrastructure/tests/postdeploy` suites in `pre_build`, after the verifier's tests. A failing test fails the build before any post-deploy script runs, so the site is not published and `05-verify-deployment.sh` does not run for that deployment. The suites now run the real scripts against fixtures with stub `aws` and `pandoc` commands, instead of copies of their logic. To run them, use `npm ci --include=dev` and then `npm test` in `application-infrastructure/tests/postdeploy`, on Linux. [Spec: 0-0-8-revive-postdeploy-tests](.kiro/specs/0-0-8-revive-postdeploy-tests/)
```

No issue link (the issue has no GitHub number). The `- TODO` placeholder, dated sections, and other entries are not touched.

## Data Models

No stored data, API contract, or template parameter changes. New records:

| Item | Content |
|------|---------|
| Stub log | One line per stub call: program name and arguments, each followed by `\x1f` |
| `VERIFICATION.md` (Record) | Skeleton in Runbook step R12 |
| `/tmp/revive-runbook.sh` | The shell functions of the runbook (code only, no values), sourced in each shell and deleted at the end. Not in the repository |
| `revive-push2` branch | Only if the order check fails (R1a): local branch at C1 holding C2 and C3; merged into `dev` by R10a and deleted with `git branch -d` after push 2. Never pushed |

## Correctness Properties

| # | Property | Check |
|---|----------|-------|
| CP1 | No script run by a test can reach AWS: the child environment holds only allowlisted names, `aws`, `pandoc`, and `node` resolve to the Stub directory, and every script run shows the expected stub calls | `run-script-security` suite; resolution check in every `createSandbox`; stub-call assertions (3.6) |
| CP2 | The suites test the real scripts: each mutation in L6 fails at least one test | L6 |
| CP3 | No script, helper, `index.html`, or `settings.json` changes | `git diff --stat origin/test dev -- application-infrastructure/postdeploy-scripts application-infrastructure/src` is empty before each push |
| CP4 | The New block is the last `pre_build` block, after the verifier's tests, and both guards fail without it | Buildspec suite, cross-guard, mutation M5 |
| CP5 | The conversion keeps coverage: every old test is in a new file or is one of the Requirement 2 changes or the deleted pair | Per-file count table in the Record (Requirement 5.4) |
| CP6 | No `.env` value leaves the shell: nothing printed, no commit or Record line holds a scanned value | `scan_staged` before every commit (R4); redaction of copied log lines (R9) |
| CP7 | Test runs leave nothing behind: no `postdeploy-run-*` directory in `os.tmpdir()` and no change under `application-infrastructure/` other than the intended files | L8 |

## Testing Strategy

### Local checks

| Check | When | Command (from the repository root) | Pass |
|-------|------|-------------------------------------|------|
| L1 baseline | Before any edit | ISSUE.md Reproduce command | Requirement 2.1 result exactly; otherwise record and stop |
| L2 interim package | Before push 1 | `cd $PKG && npm ci --include=dev && timeout 300s node ./node_modules/jest/bin/jest.js --config jest.config.js --ci` | `Tests: 3 failed, 116 passed, 119 total`, the three Requirement 2.1 titles |
| L3 verifier | Before push 1 and push 2 | `cd $VER && npm ci --include=dev && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` | No failure; before push 2 the cross-guard is listed as passed |
| L4 final package | Before push 2 | `cd $PKG && npm ci --include=dev && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` | 24 suites, no failure; record suite and test totals for R8 |
| L5 security in a dirty parent | Before push 2 | `cd $PKG && AWS_ACCESS_KEY_ID=dummy-parent-key S3_STATIC_HOST_BUCKET=parent-bucket-must-not-be-used timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js unit/run-script-security-tests.jest.mjs property/consolidation-property-tests.jest.mjs` | Both pass (Requirement 12.6) |
| L6 mutations | Before push 2, after C1 and the push 2 commits exist | M1 to M5 below, each alone, then `git restore <file>` | Each fails at least one test; afterwards L3 and L4 pass and `git status --porcelain -- <file>` is empty |
| L7 YAML and diff | Before each push | `python3 -c "import yaml; yaml.safe_load(open('application-infrastructure/buildspec-postdeploy.yml'))"`; `git diff --numstat origin/test dev -- application-infrastructure/buildspec-postdeploy.yml` | Parses; `8 0` |
| L8 leftovers | After each Jest run | `ls -d "${TMPDIR:-/tmp}"/postdeploy-run-* 2>/dev/null \| wc -l`; `git status --porcelain -- application-infrastructure` | `0`; only intended files |

Mutations (Requirement 12.5). Confirm each line number with `grep -n` first, because the commands edit by line:

```bash
S=application-infrastructure/postdeploy-scripts
# M1: drop the double-quoted README.md rewrite in 03 (expect line 122)
grep -nF 'README\.md|href="\1index.html|g' "$S/03-generate-markdown-docs.sh" && sed -i '122d' "$S/03-generate-markdown-docs.sh"
# M2: -application to -app in 01 (expect line 27)
grep -n -- '-application"' "$S/01-export-api-spec.sh" && sed -i '27s/-application"/-app"/' "$S/01-export-api-spec.sh"
# M3: drop --delete from the sync in 04 (expect line 148)
grep -n 'aws s3 sync' "$S/04-consolidate-and-deploy.sh" && sed -i '148s/ --delete//' "$S/04-consolidate-and-deploy.sh"
# M4: drop strict mode from 02 (expect line 2)
sed -n '2p' "$S/02-generate-api-docs.sh" && sed -i '2d' "$S/02-generate-api-docs.sh"
# M5: delete the five New block items (run both packages; both guards must fail)
sed -i '/^      - echo "--- Testing Post-Deploy Scripts ---"$/,/^      - cd "\$CODEBUILD_SRC_DIR"$/d' application-infrastructure/buildspec-postdeploy.yml
```

After each: run the package (L4; for M5 also L3), confirm at least one failure, `git restore <file>`, and `git status --porcelain -- <file>` is empty. Mutations run in a working tree that other agents may share; run them back to back and restore before any other step.

Tests never call `npm test`, never spawn Jest, and never read `.env`. Every spawning test has a Jest timeout of at most 120 s and every spawn a timeout of at most 30 s; spawning properties use at most 10 runs (workspace test rules 2, 5, 6).

## Autonomous execution runbook (Requirements 9 to 15)

Permissions: commit on `dev`, merge `dev` into `test` (fast-forward only), push `dev` and `test` to `origin`. Read-only AWS. HTTPS GET and HEAD to the CloudFront domain and one unkeyed `server/discover` request to `MCP_ENDPOINT`. Nothing else: no `beta` or `main`, no `github` remote, no force push, rebase, amend, or reset, no AWS write, no SSM or Secrets Manager read.

### R0. Shell setup and the runbook functions

Every tool call starts a new shell. Each runbook command block starts with:

```bash
set +x
cd "$(git rev-parse --show-toplevel)"
# >! Load .env without echoing it. Never set -x, cat, env, printenv, or echo a value.
set -a; . ./.env; set +a
PIPELINE_NAME="${PIPELINE_ARN##*:}"
AWS_ARGS=(--profile "$PROFILE" --region "$REGION")
. "${TMPDIR:-/tmp}/revive-runbook.sh"
```

`revive-runbook.sh` is written once by the agent outside the repository and holds `scan_staged`, `commit_with_scan`, `redact`, `poll_execution`, and `filter_section` below. It contains code only. The commands never pass a `.env` value as a command-line argument when a builtin or a config file can carry it (`printf` into a process substitution, `curl --config`), so values do not appear in the process list either.

### R1. Order check (Requirement 9), before push 1 only

```bash
git fetch origin
GATE="$(git log --reverse --format='%H%x09%s' origin/test -- application-infrastructure/buildspec.yml |
  awk -F'\t' 'index($2, "0-0-8-prune-tests-and-ensure-automation:") == 1 { print $1; exit }')"
[[ "$GATE" =~ ^[0-9a-f]{40}$ ]] && echo "gate ${GATE:0:7}" || echo "ORDER: no gate commit on origin/test"
PROBE=application-infrastructure/src/lambda/auth-function/tests/unit/gate-probe.test.js
aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 20 "${AWS_ARGS[@]}" \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text |
while read -r id status rev; do
  [[ "$rev" =~ ^[0-9a-f]{40}$ ]] || continue
  git cat-file -e "${rev}^{commit}" 2>/dev/null || { echo "$id $status ${rev:0:7} not-fetched"; continue; }
  git merge-base --is-ancestor "$GATE" "$rev" || continue
  probe=absent; git cat-file -e "${rev}:${PROBE}" 2>/dev/null && probe=present
  gated="$(git show "${rev}:application-infrastructure/buildspec.yml" | grep -cF 'NODE_ENV=test npm test || exit 1')"
  echo "$id $status ${rev:0:7} probe=$probe gated-lines=$gated"
done
```

Executions are listed newest first. Pass when: a gate commit was found (9.2); some line is `Succeeded` with `probe=absent` and `gated-lines=2` or more (9.3); and the first printed line is `Succeeded` (9.4). Otherwise follow R1a. The gate commit is the oldest prune-prefixed commit touching `buildspec.yml`; a later prune fix commit does not change it, and the commit may change other files too (9.2).

### R1a. Order not met: push 2 work on `revive-push2` (Requirement 9.6, P1)

Push nothing. C1 stays on `dev`, and push 2's work goes on a local branch that starts at C1:

```bash
git switch dev
[[ "$(git log -1 --format=%s)" == "0-0-8-revive-postdeploy-tests: pin tests/postdeploy"* ]] || echo "P1: dev is not at C1, stopped"
git switch -c revive-push2     # local only; never pushed
```

On `revive-push2`, follow implementation order step 5 exactly: build push 2's contents, run L3, L4, L5, and L8, commit C2; do component 7, commit C3 (both with `commit_with_scan`, with the contents R10 lists); then run L6 and L7, with `HEAD` in place of `dev` in L7's `git diff`. Then:

```bash
git switch dev
git log --oneline -1 dev           # C1
git log --oneline dev..revive-push2  # C2, C3
```

Record the order check lines, the C1, C2, and C3 short SHAs, and that `revive-push2` holds push 2's work, then stop with the report in R11. The Record and the spec documents stay untracked in the working tree; switching branches does not touch them.

A later run resumes here: R1 again; when it passes, push 1 from `dev` with R5 (the O1 merge may move `dev`; `revive-push2` is left as it is), then R6 to R9, then R10a.

### R2. Local gate before each push (Requirement 12)

Push 1: L1 (once), L2, L3, L7, L8. Push 2 and every corrective push: L3, L4, L5, L6, L7, L8. Record each command (names, not values), its counts, and the mutation results.

### R3. `.env` handling (Requirement 11)

- Loaded only as in R0. No command prints a value.
- AWS calls use `--query` so only statuses, execution IDs, UUIDs, phase names, and git SHAs are printed. A CodeBuild build ID starts with the project name, which is built from `.env` values, so it is kept in a variable and only `${BUILD_ID##*:}` (its UUID) is printed. Log group names are written as `/aws/codebuild/${PREFIX}-${PROJECT_ID}-${STAGE_ID}-PostDeploy`.
- HTTP: `curl` writes the body to `/dev/null` and its error text to `/dev/null` (a resolve error names the host); only the status code and curl's exit code are recorded. URLs reach `curl` through `--config <(printf 'url = "%s"\n' "…")`. This is stricter than Requirement 11.5's temporary body file.
- Copied log lines pass through `redact` (R9) before they reach any file.

### R4. Value scan before each commit (Requirement 11.6, O2)

```bash
scan_staged() {  # $1 = file holding the commit message. Returns 0 when nothing matched.
  # >! Prints only variable names and file names. Each value reaches grep as a pattern file
  # >! on a pipe (printf builtin), never as an argument, so it is not printed or in ps.
  local msg_file="$1" found=0 name value file rest
  rest="${PIPELINE_ARN#*:*:*:*:}"
  local -A values=(
    [TEST_MCP_API_KEY]="${TEST_MCP_API_KEY}"
    [PIPELINE_ARN]="${PIPELINE_ARN}"
    [ACCOUNT_ID]="${rest%%:*}"
    [CLOUDFRONT_DIST_ARN]="${CLOUDFRONT_DIST_ARN}"
    [CLOUDFRONT_DOMAIN]="${CLOUDFRONT_DOMAIN}"
    [MCP_ENDPOINT]="${MCP_ENDPOINT}"
    [APPLICATION_STACK_NAME]="${APPLICATION_STACK_NAME}"
    [NETWORK_STACK_NAME]="${NETWORK_STACK_NAME}"
    [STAGE_PREFIX]=""
  )
  [[ -n "${PREFIX}" && -n "${PROJECT_ID}" && -n "${STAGE_ID}" ]] && values[STAGE_PREFIX]="${PREFIX}-${PROJECT_ID}-${STAGE_ID}"
  [[ "${values[ACCOUNT_ID]}" =~ ^[0-9]{12}$ ]] || { echo "SCAN: no account ID in PIPELINE_ARN"; return 2; }
  for name in "${!values[@]}"; do [[ -n "${values[$name]}" ]] || echo "SKIPPED (empty): ${name}"; done
  while IFS= read -r -d '' file; do
    for name in "${!values[@]}"; do
      value="${values[$name]}"; [[ -n "${value}" ]] || continue
      if git diff --cached --no-renames --no-color --no-ext-diff -U0 -- "${file}" |
          grep '^+' | grep -v '^+++ ' | grep -qF -f <(printf '%s\n' "${value}"); then
        echo "MATCH ${name} in ${file}"; found=1
      fi
    done
  done < <(git diff --cached --name-only --no-renames -z --diff-filter=ACMRT)
  for name in "${!values[@]}"; do
    value="${values[$name]}"; [[ -n "${value}" ]] || continue
    grep -qF -f <(printf '%s\n' "${value}") "${msg_file}" && { echo "MATCH ${name} in commit message"; found=1; }
  done
  return "${found}"
}

commit_with_scan() {  # $1 = commit message
  [[ "$1" == "0-0-8-revive-postdeploy-tests: "* ]] || { echo "COMMIT: message needs the spec prefix"; return 1; }
  local msg; msg="$(mktemp)"; printf '%s\n' "$1" > "${msg}"
  git diff --cached --stat
  if scan_staged "${msg}"; then git commit -F "${msg}"; else echo "COMMIT: not committed"; fi
  rm -f "${msg}"
}
```

`--no-renames` makes a renamed or new file show every line as added, so converted suites are scanned in full. Only added lines are scanned, so a value that an older tracked line already holds does not block an edit nearby. On `MATCH`, replace the value with its expression (`${PREFIX}-${PROJECT_ID}-${STAGE_ID}-…`, `<account-id>`, `${CLOUDFRONT_DOMAIN}`), re-stage, and run `commit_with_scan` again. The O1 merge commit adds only content already on `origin/dev`; its fixed message has no value.

### R5. Git procedure for each push (Requirement 14.3, 14.4, O1)

```bash
git fetch origin
git switch dev
if git merge-base --is-ancestor origin/dev dev; then
  echo "dev contains origin/dev"
elif git merge-base --is-ancestor dev origin/dev; then
  git merge --ff-only origin/dev
else
  # O1: diverged. Merge commit, never rebase.
  git merge --no-ff -m "0-0-8-revive-postdeploy-tests: merge origin/dev into dev" origin/dev ||
    { git merge --abort; echo "GIT: merge conflict, stopped"; }
fi
# Stage and commit any remaining change by explicit paths with commit_with_scan.
# Ride-along check (Requirement 14.3): print only paths outside this spec's allowlist
git diff --name-only origin/test dev | grep -vE \
  '^(application-infrastructure/tests/postdeploy/|application-infrastructure/buildspec-postdeploy\.yml$|application-infrastructure/tests/postdeploy-verify/buildspec-and-wrapper-tests\.jest\.mjs$|ARCHITECTURE\.md$|docs/admin-ops/post-deploy-verification\.md$|docs/developer/release-process\.md$|\.kiro/skills/prepare-release/SKILL\.md$|\.kiro/specs/|CHANGELOG\.md$)' \
  && echo "RIDE-ALONG: stop" || echo "ride-along ok"
git status --porcelain --untracked-files=no   # only the owner's TODO.md may show
git push origin dev
git switch test && git merge --ff-only origin/test && git merge --ff-only dev && git push origin test
git switch dev
git rev-parse origin/test   # after git fetch origin; this is the pushed SHA
```

Run the block one step at a time, not as one script: a failing command or a printed `GIT:` or `RIDE-ALONG:` line ends the procedure at that step. If any `--ff-only` fails, a push is rejected, or `git switch` refuses because of local changes, switch to `dev`, record, and stop (R11). Never pull and retry. `TODO.md` holds the owner's uncommitted edit; it is never staged and `git switch` carries it as long as `dev` and `test` have the same `TODO.md`. If the sandbox refuses `git push`, write the exact commands into the Record and stop (Requirement 10.7).

Idle check, before each push to `test` (Requirement 14.2):

```bash
aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 5 "${AWS_ARGS[@]}" \
  --query 'pipelineExecutionSummaries[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]' --output text
```

The newest line must not be `InProgress` or `Stopping`. Otherwise poll every 60 s for up to 30 minutes (`poll_idle`, same shape as `poll_execution`), then stop.

### R6. Push 1, expected red (Requirements 13.1, 13.2, 14.8)

Contents: commit C1 `0-0-8-revive-postdeploy-tests: pin tests/postdeploy test dependencies and run them in PostDeploy pre_build` with `$PKG/package.json`, `$PKG/package-lock.json`, `$PKG/jest.config.js`, and `application-infrastructure/buildspec-postdeploy.yml`. No suite changes. Then R1, idle check, R5, R7, R8, R9.

Expected: execution `Failed`; Source, Build, and Deploy actions `Succeeded`, PostDeploy `Failed`; `PRE_BUILD` `FAILED`; no `[01-export-api-spec]` line in the stream; the static site and verifier sections passed (their `Test Suites:` lines have no `failed`); the new section shows `Tests:       3 failed, 116 passed, 119 total`, and `filter_section --failing-titles` reports exactly the three titles in Requirement 2.1. This resolves PLAN.md R1.

Push 2 work (component 1.2 onward) may start as soon as push 1 is pushed, so push 2 follows as soon as its local gate passes (Requirement 14.13). If push 2's work is already on `revive-push2` (R1a), R10a merges it after the red run instead.

### R7. Wait for the execution (Requirement 14.5)

```bash
poll_execution() {  # $1 = pushed test SHA, $2 = polls in this call (at most 14)
  local sha="$1" n=0 line=""
  # >! The SHA is interpolated into a JMESPath query, so it must be 40 hex characters
  [[ "${sha}" =~ ^[0-9a-f]{40}$ ]] || { echo "POLL: bad SHA"; return 2; }
  while (( n < $2 )); do
    line="$(aws codepipeline list-pipeline-executions --pipeline-name "$PIPELINE_NAME" --max-items 10 "${AWS_ARGS[@]}" \
      --query "pipelineExecutionSummaries[?sourceRevisions[0].revisionId=='${sha}'] | [0].[pipelineExecutionId,status]" --output text)"
    case "${line}" in *Succeeded|*Failed|*Stopped|*Superseded) echo "${line}"; return 0 ;; esac
    n=$((n + 1)); sleep 60
  done
  echo "still running: ${line}"; return 1
}
```

Run it with `14` polls per tool call (about 14 minutes, under the tool's command timeout), at most three calls, for a 30-minute cap from the push. On `Superseded`, read the newest execution's revision with the idle-check command, record it, and stop. On timeout, stop.

### R8. Read the PostDeploy build (Requirement 14.6)

```bash
EXEC_ID=<id from R7>   # validate: [[ "$EXEC_ID" =~ ^[0-9a-f-]{36}$ ]]
aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=${EXEC_ID}" "${AWS_ARGS[@]}" \
  --query 'actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime]' --output text
BUILD_ID="$(aws codepipeline list-action-executions --pipeline-name "$PIPELINE_NAME" --filter "pipelineExecutionId=${EXEC_ID}" "${AWS_ARGS[@]}" \
  --query "actionExecutionDetails[?stageName=='PostDeploy'] | [0].output.executionResult.externalExecutionId" --output text)"
# >! The build ID starts with the project name, built from .env values: print only the UUID
echo "build ${BUILD_ID##*:}"
aws codebuild batch-get-builds --ids "$BUILD_ID" "${AWS_ARGS[@]}" --query 'builds[0].phases[].[phaseType,phaseStatus]' --output text
read -r GROUP STREAM < <(aws codebuild batch-get-builds --ids "$BUILD_ID" "${AWS_ARGS[@]}" \
  --query 'builds[0].logs.[groupName,streamName]' --output text)
echo "stream ${STREAM}"
```

When `PRE_BUILD` fails, CodeBuild may omit the `BUILD` phase or leave it without a status; the log check in R9 is the proof that no script ran.

### R9. Read and filter the log (Requirement 14.7, 11.7)

```bash
aws logs filter-log-events --log-group-name "$GROUP" --log-stream-names "$STREAM" "${AWS_ARGS[@]}" \
  --query 'events[].message' --output json | jq -r '.[]' | tr -d '\r' | filter_section | redact > "$LINES_FILE"
```

`LINES_FILE` is a `mktemp` file outside the repository. The raw log is never written to disk: it is filtered and redacted in the pipe.

`filter_section` (awk) prints only: the `--- Testing Post-Deploy Scripts ---` header; inside that section, `PASS ` and `FAIL ` lines and `Test Suites:` and `Tests:` lines; `Phase complete:` lines (from the text `Phase complete:` on); and `[0N-…] INFO:` lines. The section ends at the next `Phase complete:` line. With `--failing-titles` it instead prints the sorted, unique titles of the `●` lines inside the section and their count; those titles are test names and may be recorded. It also prints `script-lines N`, the count of lines starting `[01-export-api-spec]`.

`redact` (Node, reading values from `process.env`, longest value first):

| Replaced | By |
|----------|----|
| `TEST_MCP_API_KEY`, `PIPELINE_ARN`, `CLOUDFRONT_DIST_ARN`, `MCP_ENDPOINT`, `CLOUDFRONT_DOMAIN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME` values (non-empty only) | `${NAME}` |
| `${PREFIX}-${PROJECT_ID}-${STAGE_ID}` | that expression |
| The account ID | `<account-id>` |
| `s3://<bucket>/` | `s3://${S3_STATIC_HOST_BUCKET}/` |
| Values after `REST API ID: `, `REST_API_ID=`, `Cognito User Pool ID: `, `Cognito Client ID: ` | `<rest-api-id>`, `<user-pool-id>`, `<client-id>` |

The last row is an addition: those IDs are not `.env` values, but they identify the stage's resources and add nothing to the proof.

```bash
redact() {
  # >! Values come from the environment inside node, never from arguments
  node -e '
    const e = process.env;
    const account = (e.PIPELINE_ARN || "").split(":")[4] || "";
    const stage = e.PREFIX && e.PROJECT_ID && e.STAGE_ID ? `${e.PREFIX}-${e.PROJECT_ID}-${e.STAGE_ID}` : "";
    const pairs = [
      ["TEST_MCP_API_KEY", e.TEST_MCP_API_KEY], ["PIPELINE_ARN", e.PIPELINE_ARN],
      ["CLOUDFRONT_DIST_ARN", e.CLOUDFRONT_DIST_ARN], ["MCP_ENDPOINT", e.MCP_ENDPOINT],
      ["CLOUDFRONT_DOMAIN", e.CLOUDFRONT_DOMAIN], ["APPLICATION_STACK_NAME", e.APPLICATION_STACK_NAME],
      ["NETWORK_STACK_NAME", e.NETWORK_STACK_NAME]
    ].map(([n, v]) => [v, "${" + n + "}"]);
    pairs.push([stage, "${PREFIX}-${PROJECT_ID}-${STAGE_ID}"], [account, "<account-id>"]);
    const ordered = pairs.filter(([v]) => v).sort((a, b) => b[0].length - a[0].length);
    let text = require("fs").readFileSync(0, "utf8");
    for (const [v, n] of ordered) text = text.split(v).join(n);
    text = text.replace(/s3:\/\/[^\/\s]+\//g, "s3://${S3_STATIC_HOST_BUCKET}/")
      .replace(/(REST API ID: |REST_API_ID=)[A-Za-z0-9]+/g, "$1<rest-api-id>")
      .replace(/(Cognito User Pool ID: )\S+/g, "$1<user-pool-id>")
      .replace(/(Cognito Client ID: )\S+/g, "$1<client-id>");
    process.stdout.write(text);'
}
```

### R10a. Merge `revive-push2` into `dev` (Requirement 14.14, P1)

Only when R1a was used, and only after push 1's result met R6's expectation or the first "push 1 not as expected" case in R11:

```bash
git switch dev
if git merge-base --is-ancestor dev revive-push2; then
  git merge --ff-only revive-push2
else
  # The O1 merge moved dev. Merge commit, never rebase. Its content was scanned on revive-push2.
  git merge --no-ff -m "0-0-8-revive-postdeploy-tests: merge revive-push2 into dev" revive-push2 ||
    { git merge --abort; echo "P1: merge conflict, stopped"; }
fi
```

On a conflict, record and stop (R11). Then repeat the push 2 local gate (R2) on `dev`, because `dev` may now hold the prune spec's commits, and continue with R10. After push 2 is on `origin/test`, run `git branch -d revive-push2` (it refuses an unmerged branch). `revive-push2` is never pushed, rebased, or reset.

### R10. Push 2, expected green (Requirements 13.3, 14.9)

Contents, as two local commits pushed together:

- C2 `0-0-8-revive-postdeploy-tests: ESM package, real-script suites with stub aws and pandoc, convention checks, and buildspec guards`: `$PKG/package.json`, `$PKG/jest.config.js`, `$PKG/helpers/`, every new and deleted suite under `$PKG/unit/` and `$PKG/property/`, and `$VER/buildspec-and-wrapper-tests.jest.mjs`. Stage deletions with `git rm <old file>`.
- C3 `0-0-8-revive-postdeploy-tests: document the tests/postdeploy pre_build step`: the files in component 7 (P3).

Expected: execution `Succeeded`; in the new section the `Test Suites:` and `Tests:` lines contain no `failed` and equal L4's totals; a line starting `[04-consolidate-and-deploy] INFO: Deployment complete`; `[05-verify-deployment] INFO: Outcome: passed`. Then:

```bash
for p in / /docs/api/ /docs/tools/; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 \
    --config <(printf 'url = "https://%s%s"\n' "$CLOUDFRONT_DOMAIN" "$p") 2>/dev/null)"; rc=$?
  echo "${p} ${code} curl-exit=${rc}"
done
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' \
  --config <(printf 'url = "%s"\n' "$MCP_ENDPOINT") 2>/dev/null)"; echo "server/discover ${code} curl-exit=$?"
```

Each must be `200`. Run the block once. If any line shows another status or a non-zero curl exit, record all four lines and stop (R11); do not repeat a request (Requirement 14.9). No request uses `TEST_MCP_API_KEY` (D14). This resolves PLAN.md R2.

### R11. Limits and stop conditions (Requirements 14.9 to 14.12, 15.6, D15)

| Situation | Action |
|-----------|--------|
| L1 baseline differs | Record and stop |
| Order not met (R1) | Push nothing. Keep C1 on `dev`, commit push 2's work on `revive-push2` (R1a), switch back to `dev`, record, stop |
| Conflict merging `revive-push2` into `dev` (R10a) | `git merge --abort`, record, stop |
| Pipeline busy for 30 minutes | Stop |
| Ride-along path, merge conflict, failed fast-forward, rejected push | Stop, without pulling and retrying |
| Sandbox refuses `git push` | Record the exact commands for the owner and stop; resume at R7 after the owner pushes |
| Execution `Superseded` or not finished in 30 minutes | Record the replacing revision or the last status; stop |
| Push 1 red inside the new section for another reason caused by this change (for example `npm ci`) | R1 is still shown: record and fix in push 2; no corrective push 1 |
| Push 1 green, or red outside the new section | Stop |
| Push 2 red because of this change (the new section, a buildspec parse error, a changed doc output) | Fix on `dev`, repeat R2, corrective push. At most 3 corrective pushes, then stop with execution IDs, filtered lines, and what was tried |
| Failure not caused by this change (Build or Deploy, a `05` core check this spec does not touch, a verifier or static-site test) | Record the evidence and stop; do not fix it. `cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" --query 'Stacks[0].StackStatus'` may be used to classify a Deploy failure |
| An HTTP or MCP check after the green run is not `200`, or curl exits non-zero (R10) | Record the path, status, and curl exit code of all four requests and stop; do not repeat a request |
| A run shows an AWS write is needed | Stop and report; none is planned |
| Jest process count grows during a run | `pkill -f "jest.*tests/postdeploy"` for this package's processes only, record, stop |

Read-only AWS commands used, all with `--profile "$PROFILE" --region "$REGION"` (Requirement 10.3): `codepipeline list-pipeline-executions`, `codepipeline list-action-executions`, `codebuild batch-get-builds`, `logs filter-log-events`, and, only for diagnosis, `codepipeline get-pipeline-execution`, `codepipeline get-pipeline-state`, `logs describe-log-streams`, `logs get-log-events`, and `cloudformation describe-stacks` for `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME` (skipped while empty), and the pipeline stack.

### R12. Record (Requirement 15)

`VERIFICATION.md` in this spec directory, built from redacted text and scanned by `commit_with_scan`:

```markdown
# Verification record: 0-0-8-revive-postdeploy-tests

## Baseline
(commit, date, Reproduce result, the three failing titles)

## Order check (Requirement 9)
(gate commit short SHA, the execution lines from R1, pass or the stop reason; if R1a was used, the C1, C2, and C3 short SHAs on `dev` and `revive-push2`, and how R10a merged them)

## Local checks
| Step | Command (names only) | Suites | Tests | Result |
(L2 to L8, before push 1 and before push 2 and each corrective push)

### Conversion counts (Requirement 5.4)
| Old file | New file | Tests before | Tests after |

### Mutations (Requirement 12.5)
| Mutation | File | Failing tests | Restored |

## Test stage
### Push 1 (expected red)
(commit SHAs, execution ID, start and end, duration, action table, PostDeploy phases, build UUID, stream, filtered lines, failing titles, script-lines 0)
### Push 2 (expected green)
(same, plus HTTP and MCP status codes)
### Corrective pushes
(each with the reason)
### Red window
(push 1 time to push 2 run end)

## Documentation check (Requirement 16.5)

## Deviations
(any difference from requirements.md, with its reason)

## Handover to 0-0-8-prune-tests-and-ensure-automation
(PLAN.md Section 6.8 items: manifests, the New block and its two pinning tests, lint for the Package, testing.md entry with the Linux-only note, --ignore-scripts (S2), ISSUE link, marker comments)

## Manual checks for the owner
- [ ] Push dev and test if the sandbox refused git push
- [ ] Decide whether to wait or release the order if the order check stopped the run
- [ ] Promote test to beta and main; after each PostDeploy, confirm the "--- Testing Post-Deploy Scripts ---" section passed
- [ ] Carry out any AWS write a run showed to be needed (none planned)
- [ ] Update the TODO.md line for this spec (suggested wording below)
```

Suggested `TODO.md` wording for the Record, replacing "fold into prune-tests-and-ensure-automation" (`TODO.md:10`): "own spec (D4), lands between the prune spec's phase 1 and phase 3; done on `test` when VERIFICATION.md shows the green run".

Final commit, after the green run (Requirements 13.4, 15.5, 17): C4 `0-0-8-revive-postdeploy-tests: verification record, CHANGELOG entry, and spec documents` with `CHANGELOG.md` and this spec directory (`ISSUE.md`, `PLAN.md`, `requirements.md`, `design.md`, `tasks.md`, `VERIFICATION.md`), through `commit_with_scan`, then R5 up to `git push origin dev` only. It is not merged into `test`. Delete `/tmp/revive-runbook.sh` and `LINES_FILE` afterwards.

## Error Handling

| Failure | Effect | Action |
|---------|--------|--------|
| Resolution check fails (a stub is not first) | `createSandbox` throws; no script runs | Fix the helper; never loosen the check |
| A script calls an unexpected `aws` subcommand | Stub exits 99; script fails; test fails | Review whether the script changed; add the call to the stub and to 3.6 only if it is intended |
| A spawn hits its timeout | `execFileSync` throws; test fails | Investigate; do not raise above 30 s per spawn or 120 s per test |
| Sandbox not removed after a crash | Leftover `postdeploy-run-*` in tmp | L8 finds it; remove it; the symlink is unlinked, not followed |
| `npm ci` fails in CodeBuild in push 1 | Section red for another reason; R1 still shown | Record, fix in push 2 |
| Converted suite count differs from the plan | Coverage risk | Compare per-file counts (Requirement 5.4); every missing test must be a Requirement 2 change or the deleted pair |
| Rollback after promotion | Owner reverts the commits on `dev` and promotes | Owner action; the tests and buildspec block are removed together |

## Security considerations

- **Pipeline credentials.** In CodeBuild `pre_build` the process has the PostDeploy role's container credentials and the real bucket name. The allowlisted environment, the stub-first `PATH`, the resolution check, `/dev/null` AWS config files, `AWS_EC2_METADATA_DISABLED=true` (P2), fake values, stub-call assertions, and the parent-environment test together keep `04`'s `s3 sync --delete` from reaching the real bucket (PLAN.md Section 4.1).
- **Process execution.** Only `execFileSync` with argument arrays and timeouts; the one `bash -c` string is a fixed literal (`command -v …` and `env`). No user input reaches a shell string.
- **Path handling.** Fixture paths are checked to stay inside the sandbox; the file walker does not follow symlinks; cleanup does not follow the `application-infrastructure` symlink.
- **Secrets and identifiers.** No `.env` value is printed, passed as an argument, written to a file, or committed. The scan in R4 runs before every commit, and `redact` runs before any log line is written. No step uses `TEST_MCP_API_KEY`.
- **Supply chain.** Exact pins, a committed lockfile, and `npm ci`. Install scripts (`@parcel/watcher`, `unrs-resolver`) still run in CodeBuild; `--ignore-scripts` is the prune spec's S2.
- **Shared working tree.** If another agent uses the same clone, its local commits on `dev` would show up in the ride-along check and stop the push, and `git switch test` would carry its uncommitted changes. R5's `git status --porcelain` check before switching shows the second case; stop if anything other than `TODO.md` is modified.
- **Observation, outside this spec.** Several tracked files in other spec directories already hold values this spec scans for (the account ID in `0-0-6-fix-documentation-index-ai-assist/` logs and `0-0-7-api-gateway-live-alias/VERIFICATION.md`, stage-prefixed names and the domain in the 0-0-7 and 0-0-8 records). This spec does not edit them.

## Deviations from PLAN.md and requirements.md

| # | Source | This design | Reason |
|---|--------|-------------|--------|
| 1 | PLAN.md 6.6 step 3, `git merge --no-edit dev` on `test` | `git merge --ff-only dev` (Requirement 14.4) | O1: `test` only fast-forwards to `dev` |
| 2 | O2 option text listed `PROFILE` and no stage prefix | Scan list in Requirement 11.6: no `PROFILE`, adds the stage prefix, skips empty values | Recorded in requirements.md "How the scan list in O2 was chosen" |
| 3 | Requirement 5.1, keep every assertion | `resolve-and-render-spec` reads the expected title from the fixture | Same value, no stage prefix in a new file (O2); written into Requirement 5.1 |
| 4 | Requirement 5.3, "keep" per-call timeouts | `apply-settings` CLI call gets a 15 s timeout it never had, and a temp directory instead of `/tmp` | The old call had no timeout (`apply-settings.test.js:106`); a CLI that walked `/tmp` could rewrite shared files |
| 5 | Requirement 16.3 names line 43 and the row at 144 | Also line 140, "Eleven" to "Twelve" | Same paragraph; leaving it would contradict the row |
| 6 | Requirement 11.5, bodies to temporary files | Bodies to `/dev/null`, curl errors to `/dev/null`, URLs through `--config` | Only status codes are needed; nothing is written, and the host does not appear in errors or `ps` |
| 7 | Requirement 14.7 lists the lines to copy | Adds redaction of REST API and Cognito IDs; records the failing-test titles (test names only) to prove 14.8 | 14.8 needs the three titles; IDs add nothing |
| 8 | Requirement 8.1 and 8.2 | The buildspec suite also pins the `echo` header; the cross-guard also checks the block is last | The runbook finds the section by the header; the prune spec expects the cross-guard's last-block check (prune requirements 11.8) |
| 9 | Requirement 3.4 example `execFileSync('bash', [scriptPath], …)` | `scriptPath` is the repository-relative path through the symlink, as in the buildspec | Mirrors how CodeBuild calls the scripts |

## Requirement traceability

| Requirement | Design section | Verification |
|-------------|----------------|--------------|
| 1 Self-contained ESM package | 1.1, 1.2 | L2, L4, R10 |
| 2 Stale tests | 4.2 | L1, L4 |
| 3 Run helper, stubs, scrubbed env | 3, 3.5 (P2) | `run-script-security`, L5, L8 |
| 4 Real-script suites | 3.6, 4, 4.3 | L4, L6 (M1 to M3) |
| 5 Conversion | 2, 4, 4.1 | L4, conversion counts in the Record |
| 6 Convention checks | 4.4 | L4, L6 (M4) |
| 7 PostDeploy `pre_build` step | 5 | L3, L7, R6, R10 |
| 8 Guards | 4.5, 6 | L3, L4, L6 (M5) |
| 9 Landing order | R1, R1a, R10a, R11 | Record, order check section |
| 10 Permissions | Runbook intro, R5, R11 | Record |
| 11 Secrets and records | R0, R3, R4, R9 | `scan_staged` output before each commit |
| 12 Local checks | Testing Strategy, R2 | Record, local checks section |
| 13 Push contents | R6, R10 (C3, P3), R12 | `git diff --stat` per commit |
| 14 Verification loop | R1, R5, R7 to R11, R10a | Record, test stage section |
| 15 Record and manual checks | R12 | `VERIFICATION.md` |
| 16 Documentation | 7 | Markdown review, Record |
| 17 Changelog | 8 | Final task checklist |
| 18 Scope | What is not designed here, R5 ride-along, CP3 | `git diff --name-only` before each push |

## Implementation order

1. L1 baseline; start the Record.
2. Push 1 contents (component 1.1 and 5); L2, L3, L7; commit C1 with `commit_with_scan`.
3. R1 order check. If it fails, follow R1a: do step 5 on `revive-push2`, switch back to `dev`, record, and stop. A later run resumes at this step.
4. R5, R6 to R9 for push 1; record.
5. Push 2 contents: components 1.2, 2, 3, 4, 6; then L3, L4, L5, L8; commit C2. Component 7; commit C3. L6 mutations. If R1a already did this on `revive-push2`, run R10a instead.
6. R5, R7 to R10 for push 2; HTTP and MCP checks; record. Corrective pushes per R11. Delete `revive-push2` if it was used (R10a).
7. Changelog (component 8), finish the Record, commit C4, push `dev` only.
