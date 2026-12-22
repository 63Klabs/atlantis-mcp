# Implementation Plan: agent-deploy kit

## Overview

This plan implements [design.md](design.md). It builds the `agent-deploy` kit and its setup skill under `.kiro/skills/`, tests them in the `tests/repo-checks` Jest package so the Build stage runs them, wires the kit into this repository, and proves it with the read-only pilot. It follows design.md "Implementation Order":

1. **Baseline (task 0):** re-check the design-time facts and record the starting state.
2. **Pure libraries (task 1):** the kit skeleton, the `tests/repo-checks` configuration, and every library without side effects, each with its tests.
3. **AWS, secrets, traffic, and stage operations (task 2)** against fakes.
4. **Local operations (task 3):** git operations, gate, commit gate, run state, preflight, probe, rules, hook, extensions, selftest, and the leak property.
5. **Agent-access template (task 4)**, with V11 and V12 checked against the AWS documentation.
6. **Skills and references (task 5)**, then `CHECKSUMS` and the `kit-files` test.
7. **Full local check (task 6).**
8. **Integration in this repository (task 7):** Manifest, Shim, Run file, `.gitignore`, the requirements edits, the AGENT-DEPLOY banners, the docs, and last the hook file.
9. **Owner gate (task 8):** stop for Owner tasks 1 and 3 (G4).
10. **Pilot (task 9):** P0 to P8, the Record, and Owner task 2 prepared.
11. **Commits (task 10)** through `ad local commit`.
12. **Final task (task 11):** the changelog entry with the version lookup repeated, the finished Record, and the final commit.

Paths are relative to the repository root. `KIT` is `.kiro/skills/agent-deploy`, `SETUP` is `.kiro/skills/agent-deploy-setup`, `RC` is `application-infrastructure/tests/repo-checks`, `SPEC` is `.kiro/specs/0-0-8-agent-deploy-kit`, and `SHIM` is `.kiro/agent-deploy/ad`. "Section n" means the numbered section of design.md "Components and Interfaces". P1 to P9 are the Correctness Properties, P0 to P8 in task 9 are the pilot steps, V1 to V13 are the runtime verification items, and G1 to G9 are the design gaps below. Requirement numbers refer to [requirements.md](requirements.md). [PLAN.md](PLAN.md) holds the evidence and Decisions 1 to 29. The facts were read on 2026-12-16 at `c600e8b`.

### Design gaps and the readings this plan uses

The design leaves these points open or in conflict with a requirement. The implementing agent uses the reading in the table, records each one under "Deviations" in the Record, and does not edit design.md. The owner may overrule any row in the session.

| # | Gap | Reading used | Where |
|---|-----|--------------|-------|
| G1 | Requirement 10.2.4 asks preflight to check that the agent's environment holds no Manifest variable. The Shim's `env -i` hides that environment from `ad.mjs` | The Shim also passes `AD_PARENT_ENV_NAMES`: the names (never values) of its inherited environment, from `compgen -e`, joined by spaces. `preflight` compares them with the Manifest's `variables` and `overrides` and prints `ok` or `STOP: agent environment holds <NAME>`. No other operation reads it | 1.8, 3.5 |
| G2 | Requirement 15.3 blocks a part that names a StageId the Manifest does not list. Section 17 checks profiles only | Like the `profile` check, the hook reads `PREFIX` and `PROJECT_ID` from the Stage files into memory and blocks an `aws` part containing `<P>-<J>-<x>` where `<x>` is not a Stage's `STAGE_ID`, with reason `stage id`. Never printed | 3.7 |
| G3 | Section 8 gives `traffic` no AWS calls and `aws-read-extra` no CloudFormation call, but `request` needs the network stack's outputs and parameters, every `aws-read-extra` operation resolves a logical ID, and every Stage operation runs the `sts:get-caller-identity` pre-check | The bootstrap pre-check and Lookups run under the `core` allowlist. `traffic` adds `cloudformation:describe-stacks`; `aws-read-extra` adds `cloudformation:describe-stack-resource`. The agent role already allows both under core, so `agent-access.yml` is unchanged | 2.1, 2.7, 2.8 |
| G4 | Requirement 23.1 needs Owner tasks 1 to 3 before the pilot, but Owner task 2 removes each override only after `names` prints `override matches`, which happens in the pilot | The pilot waits for Owner tasks 1 and 3 only. Owner task 2 is prepared from the P3 output and listed in the Record | 8, 9 |
| G5 | Requirement 1.6 and V6 name `local selftest`, which the design lists in `local.mjs` but does not define | `local selftest` prints, for each external command the kit runs (`node`, `bash`, `env`, `aws`, `git`, `curl`, `python3`, `ps`), its version line or `missing`, then `gnu-only: none` (the kit does its date arithmetic in Node). It reads no Stage file and makes no AWS call | 3.9 |
| G6 | `local hook` passes through bootstrap steps 1 and 2. During development, or after a bad edit, a checksum or Manifest failure would exit 3, and Requirement 2.1 refuses every operation except `preflight` and `rules` on an invalid Manifest | `local hook` is exempt from the Manifest refusal like `preflight` and `rules`. Any failure before `decide` runs is logged as `<utc> error <class>` in `hook.log`. It exits 0 in `observe` mode and exits 2 with `agent-deploy guard: kit error` in `enforce` mode | 1.8, 3.7 |
| G7 | Requirement 5.8 says the Shim checks `CHECKSUMS` and the major version. Section 2 does both in `ad.mjs` | Follow the design. The Shim stays the 30-line file of Section 1 | 1.8 |
| G8 | requirements.md still holds text from before the design: 9.1 repeats the old bullets after the new sentence; the Glossary calls an Extension "a committed shell file"; 16.2 says `ext_<op>` | Task 7.4 finishes these design-time edits (rows 9.1 and 16 of design.md "Changes made to requirements.md") and changes nothing else | 7.4 |
| G9 | Requirement 10.2.9 asks for the Extensions changed since the last Run a Record names. The design does not say how | `preflight` finds the newest commit that touched a `.kiro/specs/*/VERIFICATION.md` containing `Run ID`, then runs `git log --name-only <that commit>..HEAD -- .kiro/agent-deploy/ext/`. It prints `ok extensions: none changed` or one `WARN: extension <name> changed since <short sha>` per Extension. With no such commit it prints `ok extensions: no earlier run` | 3.5 |

### Rules for the whole plan

- **Scope (Requirement 25).** Change only `KIT`, `SETUP`, `SPEC`, `.kiro/agent-deploy/` (Shim and request body), `.kiro/agent-deploy.json`, `.kiro/hooks/agent-deploy-guard.json`, `.kiro/skills/README.md`, `RC/jest.config.js` and `RC/package.json` (and its lockfile only if a test needs a package), `docs/developer/`, `docs/admin-ops/`, `.gitignore`, `CHANGELOG.md` (task 11 only), and the first line of the three AGENT-DEPLOY.md files. Do not change `application-infrastructure/template.yml`, `buildspec.yml`, any Lambda source, Atlantis templates, `ISSUE.md`, the decisions in PLAN.md, `TODO.md`, or another spec's files. Build no MCP server or tool, change no agent-asset registry, and file no issue.
- **No commits before the commit gate (Requirement 23.6).** Do not run `git commit` or `git add` before task 10. In task 10 and later, commit only through `SHIM local commit <msg-file>`, staging by explicit path. Never push any branch. Never stage `.env-test`, `.env-beta`, `.agent-run/`, `TODO.md`, or `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md` (modified before this work started).
- **No stage access during the build (Requirements 4, 23.5).** Tasks 0 to 7 make no AWS call, read no Stage file, send no request, and read no SSM parameter. Every test uses the fakes in `KIT/tests/fakes/`, a temporary `HOME`, and a temporary project; no test reads the real `~/.kiro`, `~/.aws`, or a Stage file of this repository. In task 9 every AWS call goes through `SHIM`, except the P2 marker command, which makes none.
- **Kit code (Requirements 1.5, 5.4.1).** Node built-in modules only, ES modules, no `npm install` in `KIT`. Child processes start with `execFile` or `spawn` with argument arrays and a `timeout`, never `exec` or a shell string. Mark security decisions with `// >!` (JavaScript) or `# >!` (bash, YAML). The ESLint rules in `RC/eslint.config.js` apply: `no-console` is an error outside tests, so kit code writes through `lib/output.mjs` (`process.stdout.write`), 2-space indent, single quotes, semicolons, `curly`. Add JSDoc to every exported function.
- **CHECKSUMS during development.** `ad.mjs` refuses to run when `scripts/CHECKSUMS` is stale. After every edit under `KIT/scripts/`, and before any test that spawns the kit, run `node KIT/tests/tools/write-checksums.mjs` (task 1.8). It lives outside `scripts/`, so it is not checksummed itself. Never edit `CHECKSUMS` by hand.
- **Tests (Requirement 21, test-execution steering).** Kit tests are `KIT/tests/*.jest.mjs`, import from `@jest/globals`, and run in `RC`. Run one file with the Jest binary from `RC` under `timeout` (see "How to run the kit tests"). Never run `npm test`, never call Jest or `npm` from inside a test, and never start a real Jest from the `gate` tests. Spawned processes get `timeout: 30000`; Jest timeouts are at most 120 s; property tests use at most 50 runs, and at most 10 where a run spawns the kit, with the seed from `FC_SEED` and printed on failure. Temporary directories come from `mkdtempSync` and are removed in `afterEach`. Before and after a Jest run, check `ps aux | grep -E "jest" | grep -v grep`; leave other agents' processes alone, and if this run's count grows, kill only this run's processes and stop.
- **Fixtures.** `.gitignore` ignores `node_modules/` and every dotfile (`.*`), so committed fixtures must not need either. Tests write Stage files, `.gitignore`, and fixture packages with `node_modules/jest/bin/jest.js` into temporary directories at run time. No fixture file may be named `*.test.js` or `*.jest.mjs` unless it is a real test, because `RC/jest.config.js` matches both. Temporary git repositories set `user.name` and `user.email` with `git config` inside the repository, because the Shim's `env -i` drops `GIT_*` variables and CodeBuild has no global git identity.
- **Tool calls.** One mutating command per tool call (RA lesson 18). If a command is refused or prompts in task 9 or later, do not rewrite it: stop, record the exact text under "Deviations", and report it as an Owner task (Requirement 19.4).
- **Record.** The Record is `SPEC/VERIFICATION.md`, started in task 0 from the section list of Requirement 20.1 and moved onto `KIT/references/record-template.md` once that exists (task 5.1). It also holds "Design gaps" (G1 to G9 with the reading used), "Runtime verification" (V1 to V13), "Files changed" (Requirement 25.2), "Documentation check" (Requirement 24.5), "Changelog version lookup", and "Issue drafts" (Requirement 25.3). Write only masked text: Expressions, `<account-id>`, SHAs, execution IDs, statuses, counts, and UTC times.

### How to run the kit tests

Commands run with `cwd` set to `RC`. The kit tests become visible to Jest in task 1.1.

| What | Command | Tool timeout (ms) |
|------|---------|-------------------|
| One kit test file | `timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js ../../../.kiro/skills/agent-deploy/tests/<file>.jest.mjs` | 360000 |
| Kit tests only | `timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js ../../../.kiro/skills/agent-deploy/tests/` | 660000 |
| The whole `RC` suite, as the Build stage runs it | `NODE_ENV=test timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js` | 660000 |
| Lint, `RC` and the kit | `npm run lint` | 300000 |
| Shim syntax | `bash -n ../../../.kiro/skills/agent-deploy/scripts/shim/ad` | 120000 |

### Stop and report

Each stop ends the run with a report that names the task, the evidence, and the decision the owner must make. Write the step and the evidence into the Record first.

| Stop condition | Where |
|----------------|-------|
| A design-time fact no longer holds and changes the design (for example `RC` cannot run a test outside its `rootDir`, or the Build stage order changed) | Task 0 |
| A requirement cannot be met as designed and none of G1 to G9 covers it | Any task |
| V11 fails in the documentation and the two-role fallback cannot meet Requirement 17 either | Task 4.1 |
| Jest processes from this run grow or do not exit | Any test run |
| Owner tasks 1 or 3 are not done. Record "pilot waiting on owner" and end the run (G4) | Task 8 |
| A pilot command prompts or is refused, or prints a `STOP` other than the expected identity `WARN`s and the `rule snippet` stop before Owner task 3 | Task 9 |
| The hook blocks or delays shell commands it should allow. Report it; the owner sets `enabled` to `false` | Tasks 7.6, 9 |
| `local commit` prints `MATCH` that the agent cannot fix in its own files, or `STOP: scan incomplete` | Tasks 10, 11 |
| The V3 simulation prints `STOP: <action> allowed` | Task 9 |

## Tasks

- [x] 0. Baseline
  - [x] 0.1 Starting state
    - Confirm the branch is `dev` and record `git rev-parse --short HEAD origin/dev test origin/test beta origin/beta`. On 2026-12-16: `dev` and `origin/dev` at `c600e8b`, `test`, `beta`, and `main` at `699e2b6`
    - Save `git status --short` in working notes as the paths this work did not create. On 2026-12-16: `SPEC/PLAN.md` modified, `SPEC/design.md` and `SPEC/requirements.md` untracked, and `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md` modified (not this spec's; never staged). `git diff --cached --name-only` prints nothing; otherwise stop
    - Tools, each in its own command: `bash --version`, `node --version`, `aws --version`, `git --version`, `curl --version`, `python3 --version`, `command -v shellcheck`, `command -v cfn-lint`. Expected as in design.md "Re-check at design time": bash 5.2, Node 24, AWS CLI 2, git 2.43, curl 8.5, no `shellcheck`, no `cfn-lint`
    - _Requirements: 1.5, 23.6_
  - [x] 0.2 Re-check the design-time facts
    - `RC/jest.config.js` has no `roots` or `modulePaths`; `RC/package.json` has `lint: eslint . --max-warnings 0`; `RC/node_modules` exists; `buildspec.yml` runs the Python unittest line, then `RC` (`npm ci --include=dev --ignore-scripts`, `npm run lint`, `NODE_ENV=test npm test`), then the Lambda packages and the three layers. Find each by its text with `grep -n`
    - `.gitignore` holds `.*` and `!.kiro`; `.kiro/hooks/` holds only `detect-release-transition.json`; `.kiro/skills/` has no `agent-deploy` folder; `ls -l .env-test .env-beta` shows mode `-rw-------` (do not read the files)
    - `template.yml` output `ApiEndpoint` is the `execute-api` URL plus `ApiPathBase`, so the Manifest's endpoint uses the network outputs (Requirement 22.2)
    - A fact that differs: record it with its new line. If it changes the design, stop
    - _Requirements: 21.1, 22.1, 22.2_
  - [x] 0.3 Baseline run of `RC`
    - `npm run lint` and the whole `RC` suite (see "How to run the kit tests"). Record the lint exit code and the `Test Suites:` and `Tests:` lines. A failure here is not caused by this spec: record it and stop
    - Start `SPEC/VERIFICATION.md` with the sections listed under "Record" in the rules above, the starting state, the tool versions, the baseline lines, and G1 to G9 under "Design gaps". It stays untracked until task 10
    - _Requirements: 20.1, 21.1_

- [x] 1. Kit skeleton and the libraries without side effects
  - [x] 1.1 Skeleton and the `RC` configuration
    - Create the folders of design.md "Module map". Write `KIT/scripts/VERSION` as `1.0.0`
    - `RC/jest.config.js`: add `roots: ['<rootDir>', '<rootDir>/../../../.kiro/skills/agent-deploy/tests']` and `modulePaths: ['<rootDir>/node_modules']`. Keep `testMatch` and `testPathIgnorePatterns`, and add `'/fixtures/'` to `testPathIgnorePatterns`
    - `RC/package.json`: `"lint": "eslint . --max-warnings 0 && npm run lint:kit"` and the `lint:kit` script of Section 22. Update `description` to name the kit tests. Do not change dependencies; `@jest/globals`, `fast-check`, and `js-yaml` are already there
    - The design applies this in step 6. It moves here so the tests of tasks 1 to 5 run from the start. Record it under "Deviations"
    - Write `KIT/tests/helpers/project.mjs` with `makeProject(overrides)`: a temporary directory holding a git repository (local `user.name` and `user.email`), a `.gitignore` with `.env-*` and `.agent-run/`, a valid Manifest for stages `test` and `beta`, Stage files at mode `0600` with fake identifiers (12-digit fake account IDs) and `ssm:` references, a symlink `.kiro/skills/agent-deploy` to `KIT`, and the Shim copied to `.kiro/agent-deploy/ad`. It returns paths and a `run(args, { stdin, env })` helper that calls the Shim through `execFile` with `tests/fakes` first on `PATH`, a temporary `HOME`, and `timeout: 30000`
    - Write `KIT/tests/fakes/aws` and `KIT/tests/fakes/curl` (Node scripts, mode `0755`) as in "Testing Strategy": `aws` logs its argv as JSON to `$FAKE_AWS_LOG` and answers from `$FAKE_AWS_FIXTURES/<service>.<operation>[.<n>].json`, or exits 254 with `An error occurred (<Code>)` for `*.error`; `curl` logs only `header-count=<n>` and returns a fixture status. Also `KIT/tests/fakes/git`, which logs its argv and then runs the real `git` found later on `PATH` (Requirement 21.2). The fakes receive their `FAKE_*` settings through a file under the temporary `HOME`, because the Shim's `env -i` drops other variables
    - One smoke test, `KIT/tests/skeleton.jest.mjs`, proves `RC` finds it, imports `fast-check`, and spawns `bash`. Run it, then `npm run lint`. Delete the smoke test once `args.jest.mjs` exists
    - _Requirements: 1.2, 21.1, 21.2, 21.5, 21.6, 25.2_
  - [x] 1.2 `time.mjs`, `output.mjs`, `args.mjs`
    - `lib/time.mjs`: parse the two time forms of Section 3 to epoch milliseconds (accept `Z` and `+00:00`), format UTC as `YYYY-MM-DDTHH:MM:SSZ`, and build Run IDs `YYYYMMDDtHHMMSSz`
    - `lib/output.mjs`: `line`, `warn`, `stop`, `refused`, `kv`, each through a mask function set by the bootstrap (identity until `mask.mjs` exists); exit helpers for codes 0 to 3
    - `lib/args.mjs`: one validator per type in Section 3. Manifest-keyed types take the Manifest view; `msgFile` and `specDir` use `realpath`; `ref` runs `git rev-parse --verify` through `lib/git.mjs` (a stub until task 3.1). Errors are `refused: argument <n>: <type>` and never hold the argument
    - `tests/args.jest.mjs`: valid and invalid samples for every type, and in-process P3 (50 runs) on the validators. The spawning half of P3, every operation's arity, and exit 2 with an empty fake `aws` log, are added in task 1.8
    - _Requirements: 1.6, 5.4, 5.5_
  - [x] 1.3 `schema.mjs`, `manifest.schema.json`, `manifest.mjs`
    - `references/manifest.schema.json` (draft 2020-12) for every key of Requirement 2.2, with the rules of Section 4: `ssmRoots` pattern and the case-insensitive `TEST`/`PROD` `not`, caps ranges, `hookMode`, the two `gate.packages` kinds, optional `namespaces`, `dimensionSets`, `keySets`, `extensions` names matching `^[a-z][a-z0-9-]{1,30}$`
    - `lib/schema.mjs` implements exactly the keyword subset of Section 4 and returns JSON pointers for each failure. `lib/manifest.mjs` loads `.kiro/agent-deploy.json` from `AD_PROJECT_ROOT`, validates it, runs the string walk (refuse `^arn:`, `^https?://`, and `\b\d{12}\b` everywhere except `requests.*.body`), applies defaults, and exposes accessors
    - `tests/manifest.jest.mjs`: the schema uses no keyword outside the subset; each failing rule prints its pointer; the walk rejects an account ID, an ARN, and a URL in any string and accepts them in nothing; `TEST` and `PROD` roots in mixed case are refused; the Section 22 Manifest validates
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 4.6_
  - [x] 1.4 `stagefile.mjs`
    - Parse as in Section 5: skip blanks and `#` lines; require `^([A-Z][A-Z0-9_]*)=(.*)$`; unquote one pair of quotes; refuse `$(`, a backtick, `${`, an unquoted `;`, and an `export ` prefix with the line number only; refuse group or other mode bits and a file `git check-ignore -q` does not ignore; class each name from the Manifest (identifier, secret or pii as an `ssm:` reference, override flagged); `WARN: unknown name <NAME>` for any other. A Secret that is not `ssm:` prints `STOP: <NAME> must be an ssm: reference`
    - `tests/stagefile.jest.mjs`: each rule, the six required identifiers, `override: <NAME>` once per operation, and P4 (50 runs in process, plus 10 spawning runs in task 1.8): lines with `$(touch <marker>)`, backticks, `;`, `export`, and quotes never create the marker
    - _Requirements: 3.1, 3.1.1, 3.2, 3.3, 3.5_
  - [x] 1.5 `naming/atlantis.json` and `naming.mjs`
    - The table of Section 7 for `pipeline@2`, `pipeline-github@2` (inherits), `network@0.2`, and `storage-s3-artifacts@2`, plus the SSM application hierarchy
    - `lib/naming.mjs`: substitute P, J, S, R, A; keep each pattern as its Expression; map Manifest `names` placeholders to `P`, `J`, `S`; lazy Lookups with one `describe-stacks` per stack kind per process (through an injected caller, so this file has no side effects); endpoint resolution in source order with `customApiUrl` reduced to its host; `SKIPPED (no output): <name>` for an absent output; `STOP: unknown template <name>@<major>`
    - `tests/naming.jest.mjs`: every entry for each template variant, Lookups, endpoint order, overrides, the unknown-template stop, and P6 (50 runs): `mask(name) == expression` for every entry
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.6_
  - [x] 1.6 `mask.mjs`
    - Section 9: value replacements longest first (Stage values as `${NAME}`, Derived names as Expressions), then the fixed JWT, IPv4, 12-digit, and key/token/secret patterns, then the PII line rule. Patterns are bounded and have no nested quantifiers. JavaScript has no inline `(?i)`, so the key pattern uses the `i` flag
    - `tests/mask.jest.mjs`: value order (a value that contains another), each pattern, PII withholding, P5 (50 runs: idempotent and no value survives), and a linear-time check (100 KB input in under 200 ms)
    - _Requirements: 5.6, 13.1, 13.2, 13.3, 13.4_
  - [x] 1.7 `state.mjs` and `lock.mjs`
    - Section 10: `.agent-run/` and `<run-id>/` at `0700`, files at `0600`, created only after `git check-ignore` confirms `.agent-run/`; `current`; the state-key allowlist with each value checked against its argument pattern; `WARN: <name> differs from state` when an explicit argument differs; locks with `O_EXCL`, `process.kill(pid, 0)`, and `WARN: stale lock removed`
    - `tests/state-lock.jest.mjs`: key allowlist, refused values, modes, the ignore check, `STOP: busy <scope>`, and the stale lock
    - _Requirements: 5.7, 12.1, 12.3, 12.4_
  - [x] 1.8 Registry, bootstrap, Shim, and the checksum helper
    - `lib/ops.mjs`: one entry per operation in the shape of Section 2 (`name`, `scope`, `module`, `args`, `lock`, `timeoutMs`, `writes`, `aws`), for every operation in Sections 11 to 18, plus the hidden `__scan`. Timeouts: 960000 for `idle` and `poll`, 360000 for `exec-for-sha`, 600000 for `local gate` and `local preflight`, 120000 otherwise (Requirement 19.3)
    - `scripts/ad.mjs`: the six steps of Section 2, the first-argument rule (`local` or a Manifest Stage, else exit 2), the Manifest refusal except `local preflight`, `local rules`, and `local hook` (G6), and `STOP: internal <ErrorClass>` with no message. Stage operations get the Stage pre-checks in task 2.3
    - `scripts/shim/ad`: the file of Section 1, plus `AD_PARENT_ENV_NAMES` (G1). Every expansion quoted. Mode `0755`
    - `tests/tools/write-checksums.mjs`: writes `scripts/CHECKSUMS` as `sha256  path` lines, sorted, for every file under `scripts/` except `CHECKSUMS`. Run it now and after every later edit under `scripts/`
    - Tests, in `tests/dispatch.jest.mjs`: each exit code; unknown first argument and unknown operation; a stale checksum and a major mismatch exit 3; the clean environment (a parent `AWS_PROFILE`, `AWS_REGION`, and a Manifest variable never reach a fake `aws`, whose log records its environment names); the Manifest refusal and its three exceptions; the spawning half of P3 (10 runs) and P4 (10 runs); arity for every registry entry
    - `bash -n` on the Shim. `shellcheck` is not installed (task 0.1): record that under "Runtime verification"
    - _Requirements: 1.4, 5.1, 5.2, 5.4, 5.4.1, 5.5, 5.8, 21.3, 21.4, 21.6_

- [x] 2. AWS layer, secrets, traffic, and stage operations
  - [x] 2.1 `aws-allow.mjs` and `aws.mjs`
    - The table of Section 8 with the G3 additions. `call()` refuses any `service:operation` outside both the module's list and the operation's registry entry; builds the argv of Section 8; runs `execFile('aws', …)` with the clean environment, 60 s timeout, and 8 MiB buffer; paginates with `--starting-token` up to `maxPages` and prints `WARN: truncated <n> pages`; throws `AwsError(code)` from `An error occurred \((\w+)\)` and drops the rest of stderr; retries `ThrottlingException` and `TooManyRequestsException` after 2 and 5 s; never builds `--query` from a value
    - Error mapping from design.md "Error Handling": `STOP: aws <service> <operation>: <ErrorCode>`, exit 1 for `AccessDenied` and throttling, 3 otherwise; `STOP: timeout <command>` on a child timeout
    - `tests/aws.jest.mjs`: allowlist refusals per module, pagination and truncation, error-code extraction with an ARN in stderr that never prints, throttling retry (inject the sleep so the test is fast), and no query interpolation
    - _Requirements: 7.11, 7.12, 8.5, 5.4.1_
  - [x] 2.2 `secrets.mjs`
    - `withSecret(name, fn)` as in Section 6: path under an SSM root, pattern `^/[A-Za-z0-9_.\-/]+$`, no `..`, no `TEST` or `PROD` segment in any case (`STOP: <NAME> path is for deployed applications`), `get-parameter --with-decryption` with Q `Parameter.[Type,Value]`, `SecureString` required, `STOP: secret <NAME> unavailable (<code>|not SecureString)` with exit 3, value registered with the masker only while held, no cache
    - `tests/secrets.jest.mjs`: roots, the path rules, P8 (50 runs: refused before any AWS call), the `SecureString` check, the missing-parameter stop, the value never in argv (fake `aws` log) or under `TMPDIR`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6_
  - [x] 2.3 Stage pre-checks
    - In `ad.mjs`, for every Stage operation: parse only that Stage's file; `STAGE_ID` matches the Stage pattern and no `forbiddenStageIds` pattern; no Secret assigned only to another Stage is defined; `sts get-caller-identity` returns `ACCOUNT_ID`. Each failure prints `STOP: <check>` and exits 1. Derive names and set up masking before the operation runs
    - Tests in `tests/dispatch.jest.mjs`: each check fails alone, a `prod`-like StageId is refused before any AWS call except the identity check, and `beta`'s file is never opened by a `test` operation
    - _Requirements: 5.2, 5.3_
  - [x] 2.4 Core operations, part 1
    - In `modules/core.mjs`: `idle`, `exec-for-sha`, `poll`, `actions`, `exec-start`, `stack-status`, exactly as in the Section 11 table (calls, queries, poll intervals and limits, printed lines, state writes, exit codes). Sleeps go through an injectable function so tests do not wait
    - `tests/core-ops.jest.mjs`: busy then idle, busy to the limit, SHA found and not found, each final status of `poll`, the poll limit, action order, the stored `execId:<stage>` and `execStart:<stage>`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7, 7.10, 7.11, 12.3_
  - [x] 2.5 Core operations, part 2
    - `build-lines`, `build-failure`, `log-scan`, `alarms` as in Section 11: the CodeBuild action match by project prefix, `VERIFY_REPORT` dropped before masking, echoed buildspec lines dropped, the last `Processing function:` or `Processing layer:` block, 5 lines around the first error, the last 25 lines, literal patterns quoted for the filter syntax and refused when they contain `"`, at most 20 lines per non-zero pattern, alarms batched by 100, and the `deployed sha` comparison
    - Add these to `tests/core-ops.jest.mjs`
    - _Requirements: 7.5, 7.6, 7.8, 7.9_
  - [x] 2.6 `names` and template versions
    - `names` as in Section 7: one describe call per name by kind, `<expr> exists` or `<expr> missing`, `override matches` or `override differs` compared in memory, exit 1 at the end if any is missing. The template-version read from `Stacks[0].[Description,Tags]` lives in `lib/naming.mjs` for `preflight` (task 3.5)
    - `tests/naming.jest.mjs` gains the `names` cases: exists, missing, both override results, no value in the output
    - _Requirements: 6.5, 6.7_
  - [x] 2.7 `request.mjs` and `traffic.mjs`
    - `request.mjs`: `curl` through `--config -` with the header on stdin, the arguments of Section 6, the body file deleted in `finally`. `traffic.mjs`: the six steps of Section 12, the lock, the cap with `STOP: hourly cap`, `hosts.sha256`, the request-log line, and the origin-protection note (reads the network stack's `ApiOriginProtection` parameter, G3)
    - Write `.kiro/agent-deploy/requests/discover.json` with the body of RA design.md `discover_post` (`{"jsonrpc":"2.0","id":1,"method":"server/discover"}`). Requests send `Accept: application/json, text/event-stream` as `discover_post` did
    - `tests/traffic.jest.mjs`: `http://` refused, P9 (50 runs on the cap logic in process, 10 spawning), request-log format, the note for `401` and `403` on an `execute-api` host only, body file removed on success and failure, a keyed request whose key reaches curl's stdin only
    - _Requirements: 4.2, 5.7, 8.1, 8.2, 8.3_
  - [x] 2.8 `aws-read-extra`
    - `alarm-check`, `alarm-history`, `metric-points`, `dg-check`, `deployments-since`, `function-config` as in Section 12, with logical IDs resolved through `describe-stack-resource` (G3), ARNs compared in memory (`match` or `differs`), and the key-set check `^[A-Z][A-Z0-9_]{0,63}$`
    - `tests/extra-ops.jest.mjs`: each operation, the key-set pattern refusal, and Manifest-set arguments
    - _Requirements: 8.4, 8.5_

- [x] 3. Local operations, hook, and extensions
  - [x] 3.1 `git.mjs`, `refs`, `ride-along`, `prepush`
    - `lib/git.mjs` wraps `git` through `execFile` with argument arrays and refuses `push`, `rebase`, `reset`, `commit --amend`, `stash`, and any `neverTouchRemotes` remote (Requirement 9.6). `local refs`, `local ride-along`, and `<stage> prepush` as in Section 13, including `STOP: not on <devBranch>`, the glob conversion, the `beta` check against the remote `test` tip, and `pushedSha:<stage>`
    - `tests/git-ops.jest.mjs` against temporary repositories with a local bare remote: level and behind, wrong branch, ride-along ok and stop, each prepush check, and the refused git verbs
    - _Requirements: 9.3, 9.4, 9.5, 9.6_
  - [x] 3.2 `local gate`
    - As in Section 13 for both kinds, with the 300 s timeouts, `NODE_ENV=test`, `DEPLOY_ENVIRONMENT`, `PYTHONDONTWRITEBYTECODE=1`, the Jest process count from `ps -eo args`, the printed lines, the lock, and the known-flake re-run with `flake re-run <file>: pass|fail`
    - `tests/gate.jest.mjs`: fixture packages written at test time; the npm fixture's `node_modules/jest/bin/jest.js` prints fixed `Test Suites:` and `Tests:` lines (or a `FAIL <path>` line) and exits with a chosen code, and its `lint` script runs `node -e`; the Python fixture has one passing `test_ok.py`. Cases: pass, lint failure, Jest failure, flake re-run pass and fail, a failure outside `knownFlakes` (no re-run), `all` order, and `npm ci` skipped when `node_modules` exists
    - _Requirements: 9.1, 9.2, 5.7_
  - [x] 3.3 `scan.mjs` and `local commit`
    - The seven steps of Section 14, the `+++ b/<path>` tracking, values of length under 4 skipped, values passed only in memory, `__scan` refused at the top level without the parent's token, and `STOP: scan incomplete <stage>` on a child failure
    - `tests/commit.jest.mjs`: nothing staged, prefix mismatch, lock busy, `scan ok`, `MATCH` with the right name and path, P2 (10 spawning runs), index changed between scan and commit, the commit SHA printed and stored, and `scan incomplete`
    - _Requirements: 11.1, 11.2, 11.3, 11.3.1, 11.4, 11.5_
  - [x] 3.4 `run-start` and `state`
    - `local run-start <spec-dir>` and `local state` as in Section 10; stateful operations print `STOP: no run (run local run-start)` without a Run
    - Add these to `tests/state-lock.jest.mjs`
    - _Requirements: 12.2, 12.5_
  - [x] 3.5 `local preflight` and `<stage> probe`
    - Preflight runs the checks of Requirement 10.2 in order, with G1 for check 4 and G9 for check 9, the workspace permission file discovery of Section 15 (read only), the hook file and mode, and each Stage's checks in child processes (`probe`, `names`, one-poll `idle`, Secret references resolved with no value printed, template versions). It prints one `ok`, `WARN`, or `STOP` line per check, exits 1 on any `STOP`, and writes `preflight.txt` to the Run state when a Run exists
    - `probe` as in Section 15: one smallest read per allowed call of the enabled modules, then the simulation; `WARN: owner profile (transition mode)` and `WARN: simulation skipped (owner profile)` for an Owner profile; `WARN` for a role with a path
    - `tests/preflight.jest.mjs`, with a temporary `HOME` holding fixture `~/.kiro/workspace-roots/*/permissions.yaml` files: each check's `ok`, `WARN`, and `STOP`; no file, one file, several files; owner profile; a simulation answer of `allowed` prints `STOP`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_
  - [x] 3.6 `local rules` and `references/rules-snippet.md`
    - `lib/rules.mjs` builds the YAML of Requirement 14.1 from the Manifest, including the RA AWS-write list (RA AGENT-DEPLOY.md lines 276 to 298, which `rules.mjs` holds as a table), and prints the candidate target files and the line of Section 16. It writes nothing under `~/.kiro/settings/`, `.kiro/settings/`, or `~/.kiro/workspace-roots/`
    - `references/rules-snippet.md`: the output for this repository's Manifest (Section 22), with the target written as `~/.kiro/workspace-roots/<hash>/permissions.yaml`
    - `tests/rules.jest.mjs`: one allow rule per Stage from the Manifest, every required deny, the snippet equals `references/rules-snippet.md`, and no write under the three directories (checked with a temporary `HOME`)
    - _Requirements: 14.1, 14.2, 14.3_
  - [x] 3.7 Guard hook
    - `hooks/pretooluse-guard.mjs` exports the pure `decide(command, manifestView, hostHashes)` of Section 17, with the G2 reason. `local hook` reads at most 64 KiB of stdin, takes `tool_input.command`, and acts on the mode table of Section 17 and on G6
    - `tests/hook.jest.mjs`: block and allow samples for each reason in both modes, quoted separators, unbalanced quotes, `unparsed <keys>` with key names only, the G6 error path in both modes, a run under 1 s, no value in any output, and P7 (50 runs)
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6_
  - [x] 3.8 Extensions
    - `lib/ext.mjs` and the `x` dispatch as in Section 18: name patterns, the three git checks (`STOP: extension <name> not committed`), the static refusal list, `args` validated against Section 3 types, and `ctx` limited to the extension allowlist and the state keys
    - `tests/ext.jest.mjs`: untracked, staged, and unstaged files refused; each static pattern refused; `ctx.aws` refusing `ssm`, `kms`, `iam`, `secretsmanager`, `sts` (except `get-caller-identity`), and write verbs; `ctx.print` masked; `ctx.sleep` capped
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5_
  - [x] 3.9 `local selftest`
    - As in G5
    - A case in `tests/dispatch.jest.mjs` with one command missing from `PATH`
    - _Requirements: 1.6_
  - [x] 3.10 Leak property
    - `tests/leak.property.jest.mjs`: P1 for every Stage operation and `local commit`, 10 spawning runs per operation group, each group its own `test` under 120 s. The fake `aws` embeds the generated values in names, outputs, log messages, and error text. Check stdout and stderr for each value raw and JSON-escaped
    - _Requirements: 13.1, 21.4_

- [x] 4. Agent-access template
  - [x] 4.1 V11 and V12 in the documentation
    - V11: read the CloudFormation documentation for `AWS::LanguageExtensions` and `Fn::ForEach` (AWS documentation MCP tools), and confirm a `CommaDelimitedList` parameter as the collection and `&{StageId}` in a logical ID. Record the URL and the answer. If unsupported, use the two-role fallback of Section 19 (`TestStageId`, `BetaStageId`) and record it
    - V12: for every action the stage roles allow, read its resource-level support in the Service Authorization Reference. Record each answer in a template comment and the Record
    - _Requirements: 17.1, 17.3_
  - [x] 4.2 `templates/agent-access.yml`
    - Section 19 in full: the parameters and the `Rules` assertion; per stage the role, trust with `sts:RoleSessionName` `agent-*`, the read statements (`PipelineRead`, `BuildRead`, `LogsRead`, `StackRead`, `AlarmRead`, `DeployRead`, `LambdaRead`) scoped to `${Prefix}-${ProjectId}-${StageId}-` names where V12 allows, `SecretsRead`, `SecretsDecrypt`, `SelfSimulate`, and the denies `DenyOutsideAllowlist` (the real action list), `DenyProd`, `DenyDeployedParameters`, `DenyPathQueries`, `DenyDeployedDecrypt`; the CodeCommit git role with the branch allowlist; outputs for each role ARN. Each `"*"` resource carries a `# read-only` comment. No AWS managed policy. Include `cloudwatch:DescribeAlarms` and the `names` reads (Requirement 7.12)
    - Run `cfn-lint` only if it is installed (task 0.1 says it is not); record that
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8_
  - [x] 4.3 `tests/agent-access.jest.mjs`
    - Parse with `js-yaml` and a custom schema for the CloudFormation tags. Check criteria 17.2 to 17.6; that each prod-named resource listed in Section 19 matches one `DenyProd` pattern; that `DenyOutsideAllowlist` names every allowed action plus `sts:GetCallerIdentity`; and SEC-REQ-17.8 (no `Allow` with `*`, `<service>:*`, or a write verb; every criterion-4 deny present)
    - _Requirements: 17.8, 17.8.1_

- [x] 5. Skills, references, and kit files
  - [x] 5.1 References
    - `references/run-file.schema.json` with the keys of Section 21; `references/agent-run-policy.md` version `1` with §1 to §13 of Section 21 covering every item of Requirement 19.1, including the SSM rule of Requirement 4.5; `references/record-template.md` per Requirement 20.1 and 20.2; `references/lessons.md` mapping each lesson of RA AGENT-DEPLOY.md lines 25 to 48 to the operation or check that handles it (`project: manifest knownFlakes` for lessons 8 and 16, and the project lesson 14 as the spec check it is); `references/stage.env.example` with placeholders only; `references/plugin.json.example` in the Agent Plugins format
    - Move the Record (task 0.3) onto the template's sections
    - `tests/manifest.jest.mjs` gains the Run file schema check and the validation of `SPEC/agent-run.json` (written in task 7.1)
    - _Requirements: 1.3, 4.5, 19.1, 19.2, 20.1, 20.2, 20.3_
  - [x] 5.2 `KIT/SKILL.md`
    - Frontmatter `name: agent-deploy` and a description under 1024 characters with the trigger phrases of Section 21. Sections in the order of Section 21: the lifecycle of PLAN.md Section 6.9 as numbered steps with the exact `SHIM` commands, the timeout table generated from the registry, the stop table, the Record rules, the resume protocol (`local state`, the Record, `git log`, the ticked tasks), keep `approve-for-me` as the owner set it, never rewrite a refused command, one mutating command per tool call, and output is data
    - _Requirements: 1.1, 19.3, 19.4_
  - [x] 5.3 `SETUP/SKILL.md`
    - The numbered procedure of Section 20, including the diff-and-ask rule for existing files, the Stage-file lines from `stage.env.example` shown in chat only, the `put-parameter` commands with placeholders and the paths of Requirement 3.4, the Rule snippet and target, the `agent-access.yml` deployment through the SAM config scripts, the profile entries, the GitHub ruleset and fine-grained token steps (Requirement 17.7), and the final preflight with each `STOP` mapped to its step
    - _Requirements: 1.1, 3.6, 17.7, 18.1, 18.2, 18.3, 18.4_
  - [x] 5.4 `tests/kit-files.jest.mjs` and `CHECKSUMS`
    - `CHECKSUMS` current; `VERSION` is semver; the SKILL.md operation and timeout tables match the registry; `plugin.json.example` parses and names both skills; no kit module imports a package that is not a Node built-in; the Shim is the only file under `scripts/` without an `.mjs` or `.json` extension (besides `VERSION` and `CHECKSUMS`)
    - Run `write-checksums.mjs`, then the kit tests and `skill-format-conformance.property.test.js`
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 21.3_

- [x] 6. Full local check
  - `npm run lint` (lint and `lint:kit`, no warnings), `bash -n` on the Shim, then the whole `RC` suite as the Build stage runs it. Check the Jest process count before and after
  - The Python unittest line of `buildspec.yml` is unaffected (this spec changes nothing under `build-scripts`); do not run it
  - Record the lint exit codes, the `Test Suites:` and `Tests:` lines, the kit test count, and the total `RC` run time. A failure in a kit test: fix it and repeat this task. A failure in an `RC` test the baseline passed: find the cause before continuing
  - _Requirements: 21.1, 21.5, 21.6_

- [x] 7. Integration in this repository
  - [x] 7.1 Manifest, Shim, Run file, `.gitignore`
    - `.kiro/agent-deploy.json` exactly as in Section 22, and confirm the gate packages follow `buildspec.yml` order (task 0.2). `.kiro/agent-deploy/ad` copied from `KIT/scripts/shim/ad`, mode `0755`, and identical to it (add the comparison to `tests/kit-files.jest.mjs`, skipped when the project copy is absent, so other projects' runs are unaffected)
    - `SPEC/agent-run.json` as in design.md "Data Models"
    - `.gitignore`: append the three lines of Section 22 with their comment. Confirm with `git check-ignore -v .env-test .env-beta .agent-run/` and that `git check-ignore .kiro/agent-deploy.json` reports nothing
    - Run the Manifest through `tests/manifest.jest.mjs` (it validates the real Manifest when present)
    - _Requirements: 2.1, 2.3, 3.6, 19.2, 22.1, 22.2_
  - [x] 7.2 Local operations without a Stage
    - Through `SHIM`: `local selftest` (record the output as V6), `local rules` (compare with `references/rules-snippet.md`, record the candidate target files by hash directory name only), and `local refs`. These read no Stage file and make no AWS call. If Kiro prompts, approval is the owner's choice; record the prompt either way, since the rules are not installed yet
    - _Requirements: 1.6, 9.3, 14.1, 14.2_
  - [x] 7.3 AGENT-DEPLOY banners
    - Add one first line to each of `.kiro/specs/0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md`, `.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md`, and `.kiro/specs/0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md`: `> **Historical.** Superseded by the agent-deploy kit 1.0.0 ([0-0-8-agent-deploy-kit](../0-0-8-agent-deploy-kit/)).` Change nothing else; `git diff --stat` shows one insertion per file
    - _Requirements: 22.4_
  - [x] 7.4 Finish the design-time edits in requirements.md (G8)
    - 9.1: remove the three old bullets after the new sentence, which repeat it without `--ignore-scripts` and with `timeout 300s`. Glossary "Extension": "a committed ES module in `.kiro/agent-deploy/ext/`". 16.2: run the Extension's `ops.<op>.run(ctx, args)`. No other change
    - _Requirements: 9.1, 16.1, 16.2_
  - [x] 7.5 Documentation
    - `docs/developer/agent-run-deploys.md` covering every item of Requirement 24.1, with troubleshooting rows built from design.md "Error Handling", and the security limits of design.md "Security Considerations" stated plainly (the checksum, the hook, and the static extension checks reduce mistakes; IAM is the boundary). Link it from `docs/developer/README.md`
    - `docs/admin-ops/agent-access-roles.md` per Requirement 24.2: deployment as `P-J-agent-access` through the SAM config scripts, the parameters, what the roles may and may not do, the session-name requirement, the profile entries, and removal. Link it from `docs/admin-ops/README.md`
    - `.kiro/skills/README.md`: rows for `agent-deploy` and `agent-deploy-setup` with status "Power (folder URL)", and a note that the kit publishes as a power by folder URL, not as a flat skill asset, until S1 and S3 exist
    - Documentation check without edits: `grep -n -i -E "agent|deploy" ARCHITECTURE.md DEPLOYMENT.md README.md` and the same over `docs/end-user`. Read each hit; record under "Documentation check" whether any describes agent deployments. A hit that does: record it and report it, do not edit
    - Review every new page against the Markdown standard; no account, ARN, domain, or profile name
    - _Requirements: 24.1, 24.2, 24.3, 24.5_
  - [x] 7.6 Guard hook file (last change to the kit's runtime)
    - Run `write-checksums.mjs` and the kit tests once more, then write `.kiro/hooks/agent-deploy-guard.json` exactly as in Section 17 with `hookMode` `observe` in the Manifest
    - From now on every shell command passes through the hook. Run `git status --short` as the next command and check `.agent-run/hook.log` with `read_file`: it shows no `error` line. An `error` line or a blocked command: stop and report (the owner sets `enabled` to `false`)
    - After this task, an edit under `KIT/scripts/` needs `write-checksums.mjs` before the next shell command, or the hook logs `error` (G6)
    - _Requirements: 15.1, 15.6, 22.1_

- [x] 8. Owner gate (G4)
  - Check with `local preflight` through `SHIM` once (tool timeout 600000). Owner task 1 is done when the `.env-test AGENT_TEST_EMAIL not an ssm: reference` line is gone; Owner task 3 is done when the `rule snippet` line is `ok`. Record the preflight lines in the Record. Do not run any `<stage>` operation yet. If Kiro prompts for the command, Owner task 3 is not done: record the prompt and take the "not done" path below
  - Both done: continue with task 9
  - Either not done: record "pilot waiting on owner" with the missing Owner tasks, their exact steps (from the Owner-only list below), and the paths of the uncommitted work under "Files changed". Report and end the run. The owner may commit the work (Requirement 23.6). A resumed session starts at this task
  - _Requirements: 22.3, 23.1, 23.6_

- [x] 9. Read-only pilot
  - [x] 9.1 P0 to P2
    - P0: `SHIM local run-start .kiro/specs/0-0-8-agent-deploy-kit`; record the Run ID
    - P1: `SHIM local preflight` (tool timeout 600000). Expect no `STOP`; identity `WARN`s and `WARN hook mode observe` are expected. Record every line; V13 from the template-version line
    - P2: `aws sts get-caller-identity --profile agent-deploy-hook-marker`, then `read_file` `.agent-run/hook.log`. `would-block profile`: V1 proven. `unparsed <keys>`: V1 failed; record the key names. The AWS CLI fails with a missing-profile error and makes no call
    - _Requirements: 10.1, 23.2, 23.3, 23.5_
  - [x] 9.2 P3 to P6
    - P3: `SHIM test names`, then `SHIM beta names`. Every line `exists`, every override `override matches` (V8). Prepare Owner task 2 from the result: list each override name with its result
    - P4: `SHIM test probe`, then `SHIM beta probe`. Reads `ok`; `WARN: simulation skipped (owner profile)`
    - P5: `SHIM test idle`, then `SHIM beta idle` (tool timeout 960000 each). Record the newest execution ID per Stage
    - P6: per Stage, for that execution: `actions <id>`, `build-lines <id> Build`, `build-lines <id> PostDeploy`, `stack-status`. Record the lines; check that none holds a value
    - Each command is its own tool call. No `request`, no push. V2 is proven when none of these prompted
    - _Requirements: 6.5, 7.1, 7.4, 7.5, 7.7, 10.3, 23.2, 23.3, 23.5_
  - [x] 9.3 P7, P8, and V9
    - P7: `git config --get-regexp '^credential'`; record the helper kind and whether a profile is named (V4), not the profile name
    - P8: ask the owner in chat whether to run the V3 simulation. In Transition mode record `simulation skipped (owner profile)`. Run it only with the owner's approval and an Agent profile
    - V9: record as an Owner task (import the kit from a branch as a power and confirm `scripts/` and its path survive)
    - Fill the Record: Preflight, one table per Stage, Carried values, V1 to V13 each `proven`, `owner task`, or `failed` with evidence, and every deviation
    - _Requirements: 23.3, 23.4, 23.7_

- [x] 10. Commits through the commit gate
  - Write each message with `fs_write` to `.agent-run/<run-id>/msg.txt`, first line starting `0-0-8-agent-deploy-kit:`. Before each commit, `git diff --cached --name-only` must be empty or hold only this commit's paths. Stage by explicit path, then `SHIM local commit .agent-run/<run-id>/msg.txt`. On `MATCH`, replace the value in the named file with its Expression, re-stage, and run the commit again
  - Commit 1, kit: `KIT/` and `SETUP/` (every file listed by `git status --short` under them). Message `0-0-8-agent-deploy-kit: agent-deploy kit 1.0.0 and setup skill`
  - Commit 2, repo checks: `RC/jest.config.js`, `RC/package.json`. Message `0-0-8-agent-deploy-kit: run and lint the kit tests in repo-checks`
  - Commit 3, integration: `.kiro/agent-deploy.json`, `.kiro/agent-deploy/ad`, `.kiro/agent-deploy/requests/discover.json`, `.kiro/hooks/agent-deploy-guard.json`, `.gitignore`, the three AGENT-DEPLOY.md files. Message `0-0-8-agent-deploy-kit: wire the kit into this repository (hook in observe mode)`
  - Commit 4, docs: the two new pages, the two README files, `.kiro/skills/README.md`. Message `0-0-8-agent-deploy-kit: developer and admin-ops pages for the kit`
  - Record each printed commit SHA. Do not push
  - _Requirements: 11.1, 11.4, 23.6_

- [x] 11. Final task: Record, changelog, final commit
  - [x] 11.1 Changelog entry
    - Repeat the version lookup now: the first `## v` heading is `## v0.0.8 (unreleased)` and the `(unreleased)` count is `1`. Otherwise leave `CHANGELOG.md` unchanged, record why under "Changelog version lookup", and report it
    - Under `## v0.0.8 (unreleased)`, create `### Added` between `### Breaking Changes` and `### Changed` (it does not exist on 2026-12-16), holding the entry of Section 23. Change no other entry, no intro text, and no dated section
    - Check against the convention: component first in bold, separator ` - `, the spec link last and pointing to this existing directory, no issue link
    - _Requirements: 24.4_
  - [x] 11.2 Finish the Record
    - Every template section filled; "Files changed" lists each path changed outside `.kiro/`, `docs/`, `.gitignore`, and `CHANGELOG.md` (only `RC/jest.config.js` and `RC/package.json`); "Issue drafts" holds title, problem, proposal, and acceptance for S1, S3, the flaky-test spec, U1 (artifacts bucket policy role patterns), and U2 (offer `agent-access.yml` upstream). Do not file them
    - "Owner tasks" as unchecked boxes, copied from the Owner-only list below, with exact commands and placeholders
    - _Requirements: 20.1, 20.2, 22.3, 23.7, 25.2, 25.3_
  - [x] 11.3 Final commit and report
    - Stage `CHANGELOG.md`, `SPEC/VERIFICATION.md`, `SPEC/tasks.md`, `SPEC/agent-run.json`, `SPEC/requirements.md`, `SPEC/design.md`, and `SPEC/PLAN.md` by path. Message `0-0-8-agent-deploy-kit: pilot record, changelog entry, and spec documents`. Commit through `SHIM local commit`; record the SHA. Do not push
    - Confirm `git status --short` shows only the paths saved in task 0.1 that are not this spec's, and no Jest process from this run is running
    - Report: commit SHAs, the pilot result per Stage, V1 to V13, G1 to G9 as applied, deviations, and the Owner tasks waiting in the Record
    - _Requirements: 23.6, 23.7, 24.4_

## Owner-only tasks (agents do not execute these)

> **Important**: The agent writes these into the Record as unchecked boxes in task 11.2 and does not perform them. Only tasks 1 and 3 block this plan (task 8).

1. Put `AGENT_TEST_EMAIL` into SSM as a `SecureString` at `/DEV/<prefix>-<project-id>-test/AGENT_TEST_EMAIL` with `aws ssm put-parameter --type SecureString --name <path> --value <value> --profile <your-profile>`, and replace the value in `.env-test` with `ssm:<path>`. Needed before task 9 and before any agent commit
2. After task 9.2 prints `override matches` for each, remove `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, and `MCP_ENDPOINT` from both Stage files
3. Install the rule snippet from `KIT/references/rules-snippet.md` (the same text `SHIM local rules` prints) under `rules:` in this workspace's `~/.kiro/workspace-roots/<hash>/permissions.yaml`. Needed before task 8
4. S2: remove the BT, RL, and RA rules from both permission files, and review `source *`, `set *`, `read *`, `curl *`, `node -e *`, `python3 *`, `aws cloudformation *`, `aws cloudfront *`, `aws codepipeline *`, `env`, and the one-off `bash -c` and `for` rules
5. Deploy `<prefix>-<project-id>-agent-access` from `KIT/templates/agent-access.yml` through the SAM config scripts (V10, V11), add the profile entries the setup skill prints, point the Stage files' `PROFILE` at the agent profiles, and re-run `SHIM local preflight`: the `WARN: owner profile` lines must be gone
6. Approve the V3 simulation in chat once the agent profiles exist; then switch `hookMode` to `enforce` after V1 is proven
7. Confirm V9 by importing the kit as a power from a branch, then publish `powers/agent-deploy/` to `63Klabs/atlantis-with-kiro-ai`
8. If the run ended at task 8: commit the work yourself, or finish tasks 1 and 3 and let the agent resume at task 8
9. Push `dev` when you are satisfied with the commits
10. File S1, S3, the flaky-test spec, U1, and U2 from the drafts in the Record

## Task Dependency Graph

The tasks run in order, one per wave. Edits under `KIT/scripts/` regenerate one `CHECKSUMS` file, so parallel tasks would race on it.

```json
{
  "waves": [
    { "id": 0, "tasks": ["0.1", "0.2", "0.3"] },
    { "id": 1, "tasks": ["1.1"] },
    { "id": 2, "tasks": ["1.2"] },
    { "id": 3, "tasks": ["1.3"] },
    { "id": 4, "tasks": ["1.4"] },
    { "id": 5, "tasks": ["1.5"] },
    { "id": 6, "tasks": ["1.6"] },
    { "id": 7, "tasks": ["1.7"] },
    { "id": 8, "tasks": ["1.8"] },
    { "id": 9, "tasks": ["2.1"] },
    { "id": 10, "tasks": ["2.2"] },
    { "id": 11, "tasks": ["2.3"] },
    { "id": 12, "tasks": ["2.4"] },
    { "id": 13, "tasks": ["2.5"] },
    { "id": 14, "tasks": ["2.6"] },
    { "id": 15, "tasks": ["2.7"] },
    { "id": 16, "tasks": ["2.8"] },
    { "id": 17, "tasks": ["3.1"] },
    { "id": 18, "tasks": ["3.2"] },
    { "id": 19, "tasks": ["3.3"] },
    { "id": 20, "tasks": ["3.4"] },
    { "id": 21, "tasks": ["3.5"] },
    { "id": 22, "tasks": ["3.6"] },
    { "id": 23, "tasks": ["3.7"] },
    { "id": 24, "tasks": ["3.8"] },
    { "id": 25, "tasks": ["3.9"] },
    { "id": 26, "tasks": ["3.10"] },
    { "id": 27, "tasks": ["4.1"] },
    { "id": 28, "tasks": ["4.2"] },
    { "id": 29, "tasks": ["4.3"] },
    { "id": 30, "tasks": ["5.1"] },
    { "id": 31, "tasks": ["5.2"] },
    { "id": 32, "tasks": ["5.3"] },
    { "id": 33, "tasks": ["5.4"] },
    { "id": 34, "tasks": ["6"] },
    { "id": 35, "tasks": ["7.1"] },
    { "id": 36, "tasks": ["7.2"] },
    { "id": 37, "tasks": ["7.3"] },
    { "id": 38, "tasks": ["7.4"] },
    { "id": 39, "tasks": ["7.5"] },
    { "id": 40, "tasks": ["7.6"] },
    { "id": 41, "tasks": ["8"] },
    { "id": 42, "tasks": ["9.1"] },
    { "id": 43, "tasks": ["9.2"] },
    { "id": 44, "tasks": ["9.3"] },
    { "id": 45, "tasks": ["10"] },
    { "id": 46, "tasks": ["11.1"] },
    { "id": 47, "tasks": ["11.2"] },
    { "id": 48, "tasks": ["11.3"] }
  ]
}
```

```mermaid
flowchart TD
    T0[0 Baseline] --> T1[1 Skeleton, RC config, pure libraries]
    T1 --> T2[2 AWS layer, secrets, traffic, stage operations]
    T2 --> T3[3 Local operations, hook, extensions, leak property]
    T3 --> T4[4 agent-access.yml, V11, V12]
    T4 --> T5[5 Skills, references, CHECKSUMS]
    T5 --> T6[6 Full local check]
    T6 -- failure --> FIX[Fix and repeat] --> T6
    T6 --> T7[7 Integration, docs, hook file last]
    T7 --> T8{8 Owner tasks 1 and 3 done?}
    T8 -- no --> WAIT[Record, report, end run]
    T8 -- yes --> T9[9 Pilot P0 to P8]
    T9 --> T10[10 Commits through ad local commit]
    T10 --> T11[11 Changelog, Record, final commit, report]
```

## Notes

- The whole build (tasks 0 to 7) stays uncommitted until task 10, because Requirement 23.6 allows agent commits only through the commit gate, and the gate needs Owner task 1. Keep the working tree's `git status` in the Record current so a resumed session can find its place.
- `RC` runs in the Build stage, so after the owner pushes, the first `test` Build runs every kit test in CodeBuild. That environment has `bash`, `git`, `node`, `python3`, `ps`, and `npm`, but no global git identity, which the "Fixtures" rule covers.
- Once the hook file exists (task 7.6), Kiro runs `SHIM local hook` before every shell command. In `observe` mode it never blocks, but it adds the kit's start-up time to each command.
