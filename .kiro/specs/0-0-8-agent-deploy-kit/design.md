# Design Document

## Overview

This design turns [requirements.md](requirements.md) into a buildable kit. The kit is **`agent-deploy`**. A small bash Shim in each Consuming project starts one Node process with a cleaned environment. That process loads one Stage file, derives the Atlantis names, reads Secrets from SSM when an operation needs them, runs one named operation through an AWS CLI allowlist, and prints only masked, allowlisted lines.

Around the process sit the safety layers:
- three generated Kiro rules and a committed `PreToolUse` Guard hook;
- per-stage agent IAM roles from `agent-access.yml`, with explicit denies on writes, Prod, and the `TEST` and `PROD` parameter trees;
- a git role that can push only to `dev`, `test`, and `beta`.

The kit is written in `.kiro/skills/agent-deploy/` and `.kiro/skills/agent-deploy-setup/`, tested in the `tests/repo-checks` Jest package in the Build stage, wired into this repository, and proven by a read-only pilot. [PLAN.md](PLAN.md) holds the evidence and the locked Decisions 1 to 29.

### Design principles

1. **The identity is the boundary.** IAM and the git host decide what can happen. Kiro rules, the hook, and the kit's own checks reduce mistakes, and the docs never claim more for them (Decisions 5, 6).
2. **One process per call, values in memory.** Stage values and Secrets never enter the agent's shell, an environment variable of a child process, or a command-line argument (Requirements 4, 5).
3. **Bash for dispatch, Node for the work.** PLAN.md Section 4.3 says "Bash for dispatch. Time, JSON, and redaction in one Node helper". This design takes that further: every operation is a Node module, called through `execFile` with argument arrays. There is no `jq`, no GNU `date -d`, and no shell string building. See "Changes made to requirements.md".
4. **Tables, not scattered code.** Operations, AWS calls, name patterns, and rules come from tables in the kit: `ops.mjs`, `aws-allow.mjs`, and `naming/atlantis.json`. Tests, the Rule snippet, and the SKILL.md tables read the same tables.
5. **Fail closed, print little.** Any unexpected state prints `STOP: <reason>` with no value and exits non-zero.

### What is not designed here

These belong to their own specs (Requirement 25):
- the Atlantis MCP `powers` asset type (S1);
- multi-file skill assets (S3);
- the flaky-test fixes;
- the `live-user` module;
- the upstream Atlantis issues U1 to U3.

### Re-check at design time (2026-12-16, `dev` at `c600e8b`)

| Fact | Result |
|------|--------|
| Tools on the maintainer's machine | bash 5.2.21, Node v24.15.0, AWS CLI 2.34.50, git 2.43.0, curl 8.5.0, `sha256sum`. No `shellcheck`. No `cfn-lint`, and `.venv/bin/cfn-lint` is absent. The platform is WSL2 on Linux |
| Jest in `tests/repo-checks` runs a `*.jest.mjs` file outside its `rootDir` | Yes, with `roots` naming the outside directory and `modulePaths: ['<rootDir>/node_modules']`. A probe in `/tmp` resolved `@jest/globals` and `fast-check` and spawned `bash` (1 suite, 1 test, 0.29 s) |
| ESLint from `tests/repo-checks` lints a file outside its directory | No. It reports "File ignored because outside of base path". From the repository root with `--config application-infrastructure/tests/repo-checks/eslint.config.js`, it lints such a file with exit 0 |
| Stage files | Both are mode `0600`, git-ignored, and define the six identifiers and `MCP_API_KEY` as an SSM reference under `/DEV/`. `AGENT_TEST_EMAIL` in `.env-test` is still a plain value (Owner task 1) |
| Build stage tests | `buildspec.yml:60` runs `python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'` before `tests/repo-checks` (`:68-76`), then the Lambda packages in alphabetical order, then three layers |
| `ApiEndpoint` output | The raw `execute-api` URL plus `ApiPathBase` (`template.yml:2496-2498`). The Stage files reach MCP through CloudFront at `/mcp/v1`, so the Manifest uses network outputs (Requirement 22.2) |

## Changes made to requirements.md at design time

These follow from principle 3 and the re-check. They change the language and file names only, not what the kit must do.

| Requirement | Change |
|-------------|--------|
| 1.2 | `scripts/` holds `ad.mjs`, `lib/*.mjs`, `modules/core.mjs`, `modules/traffic.mjs`, and `modules/aws-read-extra.mjs` instead of `ad` and `modules/*.sh`. `ad-node.mjs` is replaced by `lib/`. The Shim is the only bash file |
| 1.5 | `bash` 4.4 or later is needed only for the Shim |
| 9.1, 2.2 | Gate entries have a `kind` (`npm` or `python-unittest`), so the gate covers the Build stage's Python tests too (lesson 6) |
| 16 | Extensions are `.kiro/agent-deploy/ext/<name>.mjs` modules that receive a `ctx` object (`ctx.aws`, `ctx.name`, `ctx.withSecret`, `ctx.request`, `ctx.print`, `ctx.state`) instead of bash files with `ad_*` helpers |
| 21.1, 21.6 | Kit tests run in `tests/repo-checks` through `roots` and `modulePaths`. Kit lint runs through a `lint:kit` script from the repository root. `bash -n` applies to the Shim only |
| 7.12 | The core allowlist adds `codepipeline:GetPipelineState`, `codebuild:BatchGetProjects`, and `logs:DescribeLogGroups` (for `names`) and `cloudwatch:DescribeAlarms` (for `alarms`, which Requirement 7.9 already places in core) |
| 17.1, 17.3 | One SSM root parameter, `SsmRoot` (default `DEV`), instead of a list. Several roots would need a second loop in the template for little gain |

The edits are applied to requirements.md in the same commit as this file.

## Architecture

### Process model

```text
agent tool call
  .kiro/agent-deploy/ad test poll <exec-id> 14          (one Kiro allow rule matches)
        │  PreToolUse hook first: .kiro/agent-deploy/ad local hook  (stdin: event JSON)
        ▼
Shim (bash, committed in the project)
  • finds the Kit (project .kiro/skills/agent-deploy, else the installed power)
  • exec env -i PATH HOME LANG=C.UTF-8 TMPDIR [AWS_CONFIG_FILE] [AWS_SHARED_CREDENTIALS_FILE]
        AD_PROJECT_ROOT AD_KIT_DIR  node <kit>/scripts/ad.mjs test poll <exec-id> 14
        ▼
ad.mjs (Node, clean environment)
  1 verify CHECKSUMS, kit major = manifest kit
  2 load + validate manifest              lib/manifest.mjs, lib/schema.mjs
  3 look up op in registry, validate args lib/ops.mjs, lib/args.mjs
  4 stage op: parse .env-test only        lib/stagefile.mjs
      checks: STAGE_ID pattern, not forbidden, no foreign stage-only secret,
              sts get-caller-identity == ACCOUNT_ID
      derive names                         lib/naming.mjs + naming/atlantis.json
  5 run op module                          modules/core.mjs …
      AWS calls only through lib/aws.mjs   (allowlist per module, argv arrays, --query)
      secrets only through lib/secrets.mjs (ssm get-parameter, memory only)
      requests only through lib/request.mjs
  6 every line → lib/output.mjs → lib/mask.mjs → stdout
  7 exit 0 | 1 STOP | 2 refused | 3 setup error
```

The `env -i` in the Shim makes the Node process the "Clean child process" of the Glossary. Inside it, a Stage operation holds one Stage's values. `local commit` scans each Stage in its own `ad.mjs __scan <stage>` child, started with the same clean environment (Requirement 11.2).

### Layers and what each one stops

| Layer | Where | Stops | Cannot stop |
|-------|-------|-------|-------------|
| IAM agent roles | `P-J-agent-access` stack | Every AWS write, every Prod read, reads of `TEST` and `PROD` parameters, `GetParametersByPath` | Anything done with an Owner profile (Transition mode) |
| Git role or GitHub ruleset | `P-J-agent-access` or GitHub | Pushes to any branch except `dev`, `test`, `beta` | A push made with the owner's own credential |
| Kiro deny rules | Workspace permission file | Raw git rewrites, stage-file reads, raw `aws ssm` and write verbs | Commands inside scripts the rules do not see |
| Guard hook | `.kiro/hooks/` | The same, deterministically, in `enforce` mode | Calls made inside `node -e` or another script |
| Kit checks | `ad.mjs` | Wrong stage, wrong account, Prod stage IDs, bad arguments, `TEST`/`PROD` SSM paths, caps | Code that does not use the kit |

### Module map

```text
.kiro/skills/agent-deploy/
  SKILL.md
  scripts/
    VERSION                  1.0.0
    CHECKSUMS                sha256  path   (every file under scripts/ except itself)
    ad.mjs                   bootstrap, dispatch, exit codes
    lib/
      ops.mjs                operation registry (name, scope, module, args, lock, timeoutMs, state keys)
      args.mjs               argument patterns
      manifest.mjs           load, defaults, accessors
      schema.mjs             JSON Schema subset validator (no dependencies)
      stagefile.mjs          dotenv parser, refusal rules
      secrets.mjs            ssm: references, path rules, memory-only values
      naming.mjs             derived names, lookups, expressions
      aws.mjs                execFile wrapper, allowlist, pagination, error codes
      aws-allow.mjs          service/operation allowlist per module
      mask.mjs               masking rules
      output.mjs             print, STOP, exit
      state.mjs              run start, state.json, request log
      lock.mjs               lock files
      git.mjs                git calls through execFile
      request.mjs            curl through stdin config
      scan.mjs               commit scan (parent and __scan child)
      rules.mjs              Rule snippet
      preflight.mjs          preflight checks
      ext.mjs                extension loader and ctx
      time.mjs               ISO and epoch parsing
    modules/
      core.mjs               idle, exec-for-sha, poll, actions, build-lines, build-failure,
                             stack-status, log-scan, alarms, exec-start, names, probe, prepush
      local.mjs              preflight, selftest, gate, commit, refs, ride-along, rules,
                             run-start, state, hook
      traffic.mjs            request
      aws-read-extra.mjs     alarm-check, alarm-history, metric-points, dg-check,
                             deployments-since, function-config
    naming/atlantis.json
    hooks/pretooluse-guard.mjs
    shim/ad                  the Shim, copied into projects by the setup skill
  references/
    manifest.schema.json  run-file.schema.json  agent-run-policy.md  record-template.md
    lessons.md  rules-snippet.md  stage.env.example  plugin.json.example
  templates/agent-access.yml
  tests/                     *.jest.mjs, fixtures/, fakes/
.kiro/skills/agent-deploy-setup/SKILL.md
```

## Components and Interfaces

### 1. Shim (Requirements 5.8, 15.1)

`scripts/shim/ad` is copied by the setup skill to `.kiro/agent-deploy/ad` with mode `0755`. It is about 30 lines:

```bash
#!/usr/bin/env bash
# agent-deploy shim. Finds the kit and runs it with a cleaned environment.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
kit=""
for candidate in "$root/.kiro/skills/agent-deploy" "$HOME/.kiro/powers/installed/agent-deploy/skills/agent-deploy"; do
  if [ -f "$candidate/scripts/ad.mjs" ]; then kit="$candidate"; break; fi
done
if [ -z "$kit" ]; then echo "STOP: agent-deploy kit not found" >&2; exit 3; fi
# >! env -i: no inherited stage value, AWS_PROFILE, or AWS_REGION reaches the kit.
extra=()
[ -n "${AWS_CONFIG_FILE:-}" ] && extra+=("AWS_CONFIG_FILE=$AWS_CONFIG_FILE")
[ -n "${AWS_SHARED_CREDENTIALS_FILE:-}" ] && extra+=("AWS_SHARED_CREDENTIALS_FILE=$AWS_SHARED_CREDENTIALS_FILE")
exec env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TMPDIR="${TMPDIR:-/tmp}" "${extra[@]}" \
  AD_PROJECT_ROOT="$root" AD_KIT_DIR="$kit" node "$kit/scripts/ad.mjs" "$@"
```

The workspace kit is found before the installed power. This repository therefore always runs the code under review. A Consuming project runs the installed power unless it vendors the kit.

### 2. Bootstrap and the operation registry (Requirements 1.4, 5.1, 5.4, 5.5)

`ad.mjs` runs these steps in order:

1. Reads `CHECKSUMS`, hashes each listed file (itself included), and exits with 3 and `STOP: kit checksum <path>` on a mismatch. This catches accidental edits. It is not a defense against someone who edits both files, and the docs say so.
2. Loads the Manifest and checks that `kit` equals `agent-deploy@<major of VERSION>`.
3. Finds the operation in `lib/ops.mjs` and validates the arguments (Section 3).
4. Takes the lock if the operation names one.
5. Dynamically imports the module and calls `run(ctx, args)`.
6. Maps the result to an exit code. Unexpected exceptions print `STOP: internal <error class>` without the message, which may carry values, and exit 3.

Registry entry shape:

```js
{ name: 'poll', scope: 'stage', module: 'core', args: ['execId', 'polls'],
  lock: null, timeoutMs: 960000, writes: [], aws: ['codepipeline:GetPipelineExecution'] }
```

The registry drives:
- argument validation;
- the SKILL.md operation and timeout tables, checked by a test;
- `aws-allow.mjs` cross-checks, so an operation can call only the actions it declares and the module allows;
- `rules.mjs`, which needs only the Stage names, because the rule form is `<shim> <stage> *`.

### 3. Arguments (Requirement 5.4)

| Type | Pattern or rule |
|------|-----------------|
| `sha` | `^[0-9a-f]{40}$` |
| `execId` | `^[0-9a-f-]{36}$` |
| `deploymentId` | `^d-[A-Z0-9]{9}$` |
| `time` | `^[0-9]{13}$` or `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z\|\+00:00)$`, parsed by `time.mjs` to epoch milliseconds |
| `polls` | integer 1 to 15 |
| `action` | `Build` or `PostDeploy` |
| `stackKind` | `application`, `network`, `pipeline` |
| `logicalId` | `^[A-Za-z][A-Za-z0-9]{0,254}$` |
| `package`, `requestId`, `patternSet`, `extension`, `namespaceId`, `dimensionSetId`, `keySetId` | a key of the matching Manifest map |
| `msgFile` | a regular file under the current Run state, after `realpath` |
| `ref` | `^[A-Za-z0-9._/-]{1,200}$`, not starting with `-`, and resolvable by `git rev-parse --verify` |
| `specDir` | a directory under `.kiro/specs/`, after `realpath` |

Errors print `refused: argument <n>: <type>`, never the argument.

### 4. Manifest and schema (Requirements 2, 4.6, 6.4)

`references/manifest.schema.json` uses only these keywords: `type`, `properties`, `required`, `additionalProperties`, `enum`, `const`, `pattern`, `items`, `minItems`, `maxItems`, `minimum`, `maximum`, `maxLength`, `$defs`, `$ref`, and `not`. `lib/schema.mjs` implements exactly that subset. A test checks that the schema uses no other keyword.

Rules the schema enforces beyond shape:
- `ssmRoots[]` matches `^/[A-Za-z0-9_.-]+/$`, and a `not` rule refuses a segment `TEST` or `PROD` in any letter case.
- Every string except `requests.*.body` refuses `^arn:`, `^https?://`, and `\b\d{12}\b`. This runs as a walk in `manifest.mjs`, because the schema subset cannot express "every string".
- `caps.requestsPerStageHour` is 1 to 60. `caps.correctivePushes` is 0 to 5.
- `hookMode` is `observe` or `enforce`.
- `gate.packages[]` entries are `{ "kind": "npm", "path": "<repo-relative dir>" }` or `{ "kind": "python-unittest", "path": "<dir>", "pattern": "test_*.py" }`.

### 5. Stage files (Requirement 3)

`stagefile.mjs` reads the file as UTF-8 and handles each line as follows:
- A blank line or a line starting with `#` is skipped.
- Otherwise the line must match `^([A-Z][A-Z0-9_]*)=(.*)$`.
- A value wrapped in one pair of single or double quotes is unquoted.
- Values containing `$(`, a backtick, `${`, or an unquoted `;` are refused (SEC-REQ-3.1). The error gives the line number only.
- An `export ` prefix is refused. The current files have none.

`fs.statSync` refuses any mode with group or other bits. `git check-ignore -q` must succeed.

Each parsed value is classed from the Manifest:
- **identifier**: kept as a string;
- **secret** or **pii**: must be `ssm:<path>`, and is kept as a reference;
- **override**: a name the Manifest lists under `overrides` (the six old lookup names), kept and flagged.

Any other name prints `WARN: unknown name <NAME>` and is ignored.

### 6. Secrets (Requirement 4)

`secrets.mjs` exposes `withSecret(name, fn)`:
1. It resolves the reference's path and checks it against the SSM roots.
2. It refuses any path with a `TEST` or `PROD` segment, in any letter case.
3. It calls `ssm get-parameter --name <path> --with-decryption --query Parameter.[Type,Value] --output json` through `aws.mjs`, which returns the stdout to memory only.
4. It requires `SecureString`.
5. It calls `fn(value)` and then drops the reference.

Values are never cached across calls. A missing or wrong-type parameter prints `STOP: secret <NAME> unavailable (<ErrorCode>|not SecureString)`.

`--name <path>` puts the path, not the value, on the AWS CLI's command line. Paths are non-secret by Requirement 3.4.

`request.mjs` gives a Secret to `curl` only through `--config -`, with the header line written to curl's stdin:

```js
// >! Secret travels on stdin, never argv or env.
const child = spawn('curl', ['--config', '-', '--silent', '--show-error', '--max-time', '30',
  '--proto', '=https', '--max-redirs', '0', '--output', bodyPath, '--write-out', '%{http_code}', url],
  { env: cleanEnv, stdio: ['pipe', 'pipe', 'pipe'] });
child.stdin.end(`header = "x-api-key: ${value}"\n`);
```

The current Manifest has no keyed request, so this path exists for later specs and is covered by tests.

### 7. Naming and lookups (Requirement 6)

`naming/atlantis.json`:

```json
{
  "pipeline@2": {
    "sources": ["codecommit", "s3"],
    "names": {
      "pipeline": "${P}-${J}-${S}-Pipeline",
      "pipelineArn": "arn:aws:codepipeline:${R}:${A}:${P}-${J}-${S}-Pipeline",
      "buildProject": "${P}-${J}-${S}-Build",
      "postDeployProject": "${P}-${J}-${S}-PostDeploy",
      "buildLogGroup": "/aws/codebuild/${P}-${J}-${S}-Build",
      "postDeployLogGroup": "/aws/codebuild/${P}-${J}-${S}-PostDeploy",
      "applicationStack": "${P}-${J}-${S}-application",
      "pipelineStack": "${P}-${J}-${S}-pipeline"
    },
    "ssmAppHierarchy": "${ParameterStoreHierarchy}${DeployEnvironment}/${P}-${J}-${S}/"
  },
  "pipeline-github@2": { "sources": ["github"], "inherits": "pipeline@2" },
  "network@0.2": {
    "names": { "networkStack": "${P}-${J}-${S}-network" },
    "lookups": {
      "cloudfrontDomain": { "stack": "network", "output": "CloudFrontDomain" },
      "cloudfrontDistributionId": { "stack": "network", "output": "CloudFrontDistributionId" },
      "customApiUrl": { "stack": "network", "output": "CustomURLForApi" }
    }
  },
  "storage-s3-artifacts@2": { "names": { "storageStack": "${P}-${J}-storage" } }
}
```

How names and lookups work:
- **Expressions.** `naming.mjs` substitutes values to build names and keeps each pattern as its Expression. `${PREFIX}`, `${PROJECT_ID}`, and `${STAGE_ID}` in Manifest `names` map to `P`, `J`, and `S`.
- **Lookups.** These run lazily. One `describe-stacks` call per stack kind per process, with `--query 'Stacks[0].Outputs'`, is cached in memory for the call. `ParameterStoreHierarchy` comes from the pipeline stack's `Parameters` in the same way. It is used only to print the hierarchy as an Expression.
- **Endpoints.** The first source that yields a host wins. A `customApiUrl` value is reduced to its host. The URL is `https://<host><path>`.
- **`names` operation.** For each name it makes one describe call by kind:
  - stacks: `describe-stacks`;
  - pipeline: `get-pipeline-state`;
  - log groups: `describe-log-groups --log-group-name-prefix`, then an exact match in Node;
  - project names from the Manifest (functions, API, tables, user pool): one `describe-stack-resources` call on the application stack, with Q `StackResources[].PhysicalResourceId`, matched in Node;
  - CodeBuild projects: `codebuild batch-get-projects --query 'projects[].name'`.

  Where the Stage file still defines an override, `names` compares the values in memory and prints `override matches` or `override differs`.
- **Template versions.** The Atlantis templates' stack descriptions or tags may carry a version. `preflight` reads `Stacks[0].[Description,Tags]` and looks for `v<major>.<minor>.<patch>`. A different major version prints `STOP`, a different minor version prints `WARN`, and finding none prints `ok: no template version exposed`.

### 8. AWS call layer (Requirements 7.11, 7.12, 8.5)

`aws.mjs` exports `call(moduleName, service, operation, params, { query, paginate })`:
- It refuses when `service:operation` is not in `aws-allow.mjs` for the module and the calling operation's registry entry.
- It builds the argv as `[service, operation, ...params, '--profile', P, '--region', R, '--output', 'json', '--no-cli-pager', '--no-paginate', '--query', query]`.
- It runs `execFile('aws', argv, { env: cleanEnv, timeout: 60000, maxBuffer: 8 MiB })`.
- For lists it loops on `NextToken`/`nextToken` with `--starting-token`, up to `paginate.maxPages` (default 10). After the last page it prints `WARN: truncated <n> pages`.
- On a non-zero exit it extracts `An error occurred \((\w+)\)` from stderr and throws `AwsError(code)`. The rest of stderr is dropped, because it can hold ARNs.
- It never interpolates a value into `--query`. Matching by value, such as finding an execution by SHA, happens in Node.

`aws-allow.mjs`:

| Module | Allowed `service:operation` |
|--------|-----------------------------|
| core | `sts:get-caller-identity`, `ssm:get-parameter`, `codepipeline:list-pipeline-executions`, `get-pipeline-execution`, `get-pipeline-state`, `list-action-executions`, `codebuild:batch-get-builds`, `batch-get-projects`, `logs:filter-log-events`, `describe-log-streams`, `describe-log-groups`, `cloudformation:describe-stacks`, `describe-stack-resource`, `describe-stack-resources`, `describe-stack-events`, `iam:simulate-principal-policy` (probe only), `cloudwatch:describe-alarms` (alarms only) |
| aws-read-extra | `cloudwatch:describe-alarms`, `describe-alarm-history`, `get-metric-statistics`, `deploy:get-deployment-group`, `list-deployments`, `get-deployment`, `lambda:get-function-configuration` |
| traffic | none (HTTP only) |
| extensions | any `describe-*`, `get-*`, `list-*`, `filter-*`, `batch-get-*` operation except under `ssm`, `secretsmanager`, `kms`, `sts` (except `get-caller-identity`), and `iam` |

`cloudwatch:describe-alarms` is in `core` because Requirement 7.9 puts `alarms` in core. Requirement 7.12's list omits it. The design adds it to the role in Section 18 and to the traceability table.

### 9. Output and masking (Requirements 5.6, 13)

`output.mjs` provides `line(text)`, `warn(text)`, `stop(text)`, `refused(text)`, and `kv(obj)`. Every call passes through `mask.mjs` before writing. Stderr gets only `STOP` and `WARN` lines, masked too.

`mask.mjs` builds its replacements once per process:
1. Stage values (identifiers, overrides, resolved Lookup values, and resolved Secrets while they are held) map to `${NAME}`. Derived names map to their Expressions. The replacements are sorted by length, longest first.
2. Fixed patterns, applied after the values, each linear in the input:
   - `eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}` becomes `<jwt>`;
   - `\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b` becomes `<ip>`;
   - `\b\d{12}\b` becomes `<account-id>`;
   - `(?i)(key|token|secret)([^A-Za-z0-9]{1,3})[A-Za-z0-9]{20,}` becomes `$1$2<redacted>`.
3. A line containing a `pii` Secret's local part becomes `line withheld (pii)`. The local part is held only while `withSecret` runs, so this rule applies inside operations that read the email.

`build-lines` and `log-scan` also drop any line containing `VERIFY_REPORT` before masking (lesson 7).

### 10. State, locks, and run start (Requirements 5.7, 12)

```text
.agent-run/                    0700, git-ignored
  current                      the current Run ID (one line)
  <run-id>/                    0700
    state.json                 0600  { "runId", "specDir", "kitVersion", "startedAt", "values": { "<name>": "<value>" } }
    preflight.txt              0600  preflight summary
    msg.txt                    0600  commit message (written by the agent with fs_write or printf)
  requests-<stage>.log         0600  one line per request
  hook.log                     0600  observe-mode lines
  hosts.sha256                 0600  sha256 of every endpoint host resolved this Run
  lock-<scope>                 0600  { "pid", "op", "since" }
```

- **`local run-start <spec-dir>`** creates the Run state and writes `current`. Other operations use `current`. If there is none, `local state` prints `none` and stateful operations print `STOP: no run (run local run-start)`.
- **State values.** Only these keys may be written: `execId:<stage>`, `execStart:<stage>`, `commitSha`, `deploymentId:<stage>`, `first5xx:<stage>`, `pushedSha:<stage>`. `state.mjs` refuses any other key and any value that fails its argument pattern. This is how "no Identifier and no Secret" is enforced.
- **Locks.** A lock is a file created with `O_EXCL`. Its process is checked with `process.kill(pid, 0)`. A dead process's lock is removed with `WARN: stale lock removed`.

### 11. Core operations (Requirement 7)

All of these are Stage operations. `N` is the Derived name, and `Q` the `--query` expression.

| Operation | Calls | Behavior |
|-----------|-------|----------|
| `idle` | `list-pipeline-executions --pipeline-name N(pipeline) --max-results 5`, Q `pipelineExecutionSummaries[].[pipelineExecutionId,status,startTime]` | Prints the five rows, then `idle` if none is `InProgress` or `Stopping`. Otherwise it sleeps 60 s and repeats, at most 14 polls, then prints `busy` and exits 1 |
| `exec-for-sha <sha>` | same call, `--max-results 20`, Q `…[].[pipelineExecutionId,status,sourceRevisions[0].revisionId]` | Matches the SHA in Node. Polls every 30 s, at most 10 times. Prints the ID and writes `execId:<stage>`, or prints `none` and exits 1 |
| `poll <exec-id> <polls>` | `get-pipeline-execution`, Q `pipelineExecution.status` | Prints `<utc> <status>` every 60 s and stops at a final status. Exits 0 on `Succeeded`, 1 on any other final status or the limit |
| `actions <exec-id>` | `list-action-executions --filter pipelineExecutionId=<id>`, Q `actionExecutionDetails[].[stageName,actionName,status,startTime,lastUpdateTime]` | Prints one row per action, oldest first |
| `build-lines <exec-id> <action>` | `list-action-executions`, which finds the CodeBuild action whose `output.executionResult.externalExecutionId` starts with `N(buildProject):` or `N(postDeployProject):`; then `batch-get-builds --ids`, Q `builds[0].logs.[groupName,streamName]`; then `filter-log-events --log-stream-names <stream>`, paginated | Prints `build <uuid>`, then the lines matching the Manifest's `logPatterns.build` or `logPatterns.postDeploy`, with `VERIFY_REPORT` lines dropped |
| `build-failure <exec-id> <action>` | same | Drops echoed buildspec lines (`^\s*#`, `^\[Container\]`, `\|\| exit 1\s*$`). Prints the last real `Processing function:` or `Processing layer:` block, 5 lines around the first `Error`/`FAIL`/`npm ERR!`, and the last 25 lines |
| `stack-status [kind]` | `describe-stacks --stack-name N`, Q `Stacks[0].StackStatus` | Prints the status |
| `log-scan <logical-id> <start> [end] <set>` | `describe-stack-resource --logical-resource-id`, Q `StackResourceDetail.[ResourceType,PhysicalResourceId]`. For `AWS::Lambda::Function` the log group is `/aws/lambda/<physical>`, for `AWS::Logs::LogGroup` it is the physical ID. Then `filter-log-events --filter-pattern '"<literal>"'` per pattern | Prints `<pattern-name>=<count>` and at most 20 masked lines per non-zero pattern. Patterns are literal strings from the Manifest, quoted for the CloudWatch filter syntax, and refused if they contain `"` |
| `alarms [<sha>]` | `describe-stack-resources`, filtered in Node to `AWS::CloudWatch::Alarm`; then `describe-alarms --alarm-names` in batches of 100, Q `MetricAlarms[].[AlarmName,StateValue]` | Prints `<logical id> <state>`. With a SHA it first prints `deployed sha: match` or `differs`, comparing the SHA with the source revision of the newest `Succeeded` execution |
| `exec-start <exec-id>` | `get-pipeline-execution`, Q `pipelineExecution.[pipelineExecutionId,status]`, plus `list-pipeline-executions` for `startTime` | Prints and stores `execStart:<stage>` |
| `names` | Section 7 | |
| `probe` | Section 15 | |
| `prepush <ref>` | Section 13 | |

### 12. Traffic and extra reads (Requirement 8)

`request <request-id>` runs these steps:
1. Resolves the endpoint URL (Section 7) and refuses anything but `https://`.
2. Counts this UTC hour's lines in `requests-<stage>.log` and refuses at the cap.
3. Writes `sha256(host)` to `hosts.sha256`.
4. Sends the request with `request.mjs`. The body comes from the Manifest's body file, read relative to the project, and must be a regular file under `.kiro/`. The content type is `application/json`.
5. Records `<utc> <stage> <request-id> http=<code> curl_exit=<n>`.
6. Adds `note: origin protection` for `401` or `403` when the URL host is an `execute-api` host and the network stack's `ApiOriginProtection` parameter is `true`.

The body file is deleted in a `finally` block.

`aws-read-extra` operations each use a Manifest set:
- `alarm-check <logical-id>` uses `describe-alarms` with Q `MetricAlarms[0].[Namespace,MetricName,Dimensions,Period,EvaluationPeriods,DatapointsToAlarm,Threshold,ComparisonOperator,TreatMissingData,ActionsEnabled,length(AlarmActions),StateValue]`.
- `alarm-history <logical-id> <start>` uses `describe-alarm-history --history-item-type StateUpdate`.
- `metric-points …` uses `get-metric-statistics` with the namespace and dimensions from the Manifest sets, the `Sum` statistic, and a 60-second period. It polls up to `<polls>` times until a datapoint exists.
- `dg-check <logical-id>` resolves the deployment group through the stack resource, then calls `get-deployment-group`.
- `deployments-since <logical-id> <start>` uses `list-deployments --create-time-range start=<epoch>`, then `get-deployment` for each result.
- `function-config <logical-id> <key-set-id>` uses `get-function-configuration` with Q `Environment.Variables.[<keys>]`. The keys come from the key set and are checked against `^[A-Z][A-Z0-9_]{0,63}$`. This is the one place a value is placed in a query, and only keys from the Manifest are allowed.

### 13. Local gate, refs, ride-along, and prepush (Requirement 9)

`local gate <package|all> <TEST|PROD>`:

| Kind | Steps (each `execFile` under a timeout) |
|------|-----------------------------------------|
| `npm` | `npm ci --include=dev --ignore-scripts` if `node_modules` is missing, with a 300 s timeout. Then `npm run lint`, with 300 s. Then `node --experimental-vm-modules ./node_modules/jest/bin/jest.js`, with 300 s, env `NODE_ENV=test`, `DEPLOY_ENVIRONMENT=<arg>`, cwd = the package |
| `python-unittest` | `python3 -m unittest discover -s <path> -p <pattern>`, with env `PYTHONDONTWRITEBYTECODE=1`, from the repository root, with 300 s |

Notes:
- `--ignore-scripts` matches the Build stage for `tests/repo-checks`. It does not match the Lambda packages, which the buildspec installs without it. The gate uses `--ignore-scripts` everywhere, because local install scripts would run with the owner's credentials. Packages that need an install script fail visibly, and the fix is recorded.
- The Jest process count comes from `ps -eo args`, counting lines that contain `jest`, before and after each package.
- The gate prints `lint exit=<n>`, Jest's `Test Suites:` and `Tests:` lines, and `jest exit=<n>`.
- **Known flakes.** When Jest fails, `gate` parses `FAIL <path>` lines. If every failing path is in `knownFlakes`, each one re-runs alone with `--testPathPattern <escaped path>`, setting `FC_SEED` when the test reads it.

`local refs` runs `git rev-parse --abbrev-ref HEAD`, then `git rev-parse` for each branch and `<pushRemote>/<branch>`. It prints short SHAs, and `level` or `behind <n>` from `git rev-list --count`.

`local ride-along <base> <head>` runs `git diff --name-only <base> <head>`. Each path is tested against the Run file's `rideAlong` globs, converted to anchored regular expressions, with `*` matching within a segment and `**` across segments.

`<stage> prepush <ref>` runs `git fetch <pushRemote>` through `execFile`, then the checks of Requirement 9.5. It writes `pushedSha:<stage>`, the resolved ref, so `exec-for-sha` can be called with the same value.

### 14. Commit gate (Requirement 11)

```text
local commit <msg-file>
  1 refuse: nothing staged (git diff --cached --quiet), prefix mismatch, lock busy
  2 tree0 = git write-tree
  3 added = lines starting "+" (not "+++") of git diff --cached --no-renames -U0
  4 for each stage: spawn ad.mjs __scan <stage> with the clean env, stdin = JSON {added, message}
       child: parse stage file, resolve lookups, withSecret for each secret,
              list = ACCOUNT_ID, P-J-S, lookup values, secrets, pii local parts
              for each value (skip empty, length < 4): added.includes / message.includes
              print "scan ok <stage>" or "MATCH <stage> <NAME> in <path|message>"
  5 any MATCH or child exit != 0 → no commit, exit 1 (child failure prints STOP: scan incomplete <stage>)
  6 tree1 = git write-tree; tree1 != tree0 → STOP: index changed
  7 git commit -F <msg-file>; print and store commitSha
```

The path for each added line is tracked from the `+++ b/<path>` headers. `__scan` is a hidden operation. It is not in the registry's public table, and the parent process refuses it as a top-level call, because stdin must come from the parent. The parent sets `AD_INTERNAL=<random token>` in the child's environment and passes the token on stdin to show the call came from it.

### 15. Preflight and probe (Requirement 10)

`local preflight` runs the checks in the order of Requirement 10.2. The checks that touch a Stage start `ad.mjs <stage> probe` and `ad.mjs <stage> names` as children, so each Stage is isolated as in Section 14. Output looks like this:

```text
ok    kit 1.0.0 checksum, manifest agent-deploy@1
ok    tools bash 5.2 node 24 aws 2 git 2.43 curl 8.5
ok    .env-test mode 0600 ignored names match
WARN  .env-test AGENT_TEST_EMAIL not an ssm: reference        (until Owner task 1)
STOP  rule snippet: 9 lines missing in workspace permission file
WARN  hook mode observe
ok    refs on dev; test level with origin/test; beta level with origin/beta
WARN  test identity: owner profile (transition mode)
...
```

Finding the workspace permission file:
- The workspace hash is not documented.
- `preflight` lists `~/.kiro/workspace-roots/*/permissions.yaml` and picks the one whose rules include `.kiro/agent-deploy/ad local *`.
- If no file does, it prints `STOP: rule snippet not installed (run local rules)`.
- If several do, it checks all of them and prints a `WARN`.
- It reads the files only.

`<stage> probe` runs in two phases:
1. **Reads.** For each allowed read of the enabled modules, one call against a Derived name with the smallest result. For example:
   - `list-pipeline-executions --max-results 1`;
   - `describe-stacks` with Q `Stacks[0].StackStatus`;
   - `filter-log-events --limit 1` on the build log group.
2. **Simulation.** `get-caller-identity` returns an assumed-role ARN `arn:aws:sts::A:assumed-role/<role>/<session>`. The kit builds `arn:aws:iam::A:role/<role>`; roles with paths are not supported and print `WARN`. It then calls `iam simulate-principal-policy --policy-source-arn <role> --action-names <writes> --resource-arns <app stack ARN> <pipeline ARN>`, with Q `EvaluationResults[].[EvalActionName,EvalDecision]`. The writes are:
   - `cloudformation:UpdateStack`, `DeleteStack`, `ExecuteChangeSet`;
   - `codepipeline:StartPipelineExecution`, `RetryStageExecution`, `StopPipelineExecution`;
   - `codedeploy:StopDeployment`, `CreateDeployment`;
   - `cloudwatch:SetAlarmState`;
   - `lambda:UpdateFunctionCode`;
   - `ssm:PutParameter`.

   A second call checks `ssm:GetParameter` and `ssm:GetParametersByPath` on `arn:aws:ssm:R:A:parameter/PROD/x` and `parameter/x/TEST/y`. Any `allowed` prints `STOP`.

An Owner profile is a `get-caller-identity` ARN that is not `assumed-role/<P>-<J>-<S>-AgentReadOnly/`. It prints `WARN: owner profile (transition mode)` and skips the simulation.

### 16. Rule snippet (Requirement 14)

`local rules` prints the YAML from the requirements, built from the Manifest's `pushRemote`, `devBranch`, Stage names, and `neverTouchRemotes`. It prints the candidate target files as in Section 15, and the line "Add this block under rules: in that file. Agents cannot write it." `references/rules-snippet.md` shows the same output for this repository. A test compares the two.

### 17. Guard hook (Requirement 15)

Hook file:

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "agent-deploy guard",
      "description": "Blocks shell commands that read stage files, push outside dev/test/beta, call raw AWS writes or SSM, or send curl to stage hosts. Mode is set by hookMode in .kiro/agent-deploy.json.",
      "trigger": "PreToolUse",
      "matcher": "shell",
      "action": { "type": "command", "command": ".kiro/agent-deploy/ad local hook" },
      "timeout": 10,
      "enabled": true
    }
  ]
}
```

`local hook` skips the Stage-file, lock, and Run checks. It reads at most 64 KiB of stdin and parses the JSON. It calls `decide(command, manifestView, hostHashes)` in `hooks/pretooluse-guard.mjs`, a pure function, and acts on the mode:

| Mode | Decision `block` | Decision `allow` | No `tool_input.command` |
|------|------------------|------------------|-------------------------|
| `enforce` | stderr `agent-deploy guard: <reason>`, exit 2 | exit 0 | log `unparsed <keys>`, exit 0 |
| `observe` | log `would-block <reason>`, exit 0 | exit 0 | log `unparsed <keys>`, exit 0 |

How `decide` works:
- **Splitting.** It splits the command at `;`, `&&`, `||`, `|`, and newlines outside single or double quotes. If the quotes are unbalanced, it checks the whole text as one part.
- **Tokens.** Each part is split into words. The first word after `sudo`, `env`, `command`, `time`, or `timeout <n>` is the command.
- **Block reasons:**

  | Reason | Condition |
  |--------|-----------|
  | `stage file` | `.` or `source` with an argument matching a Manifest Stage file. Or `cat`, `head`, `tail`, `less`, `more`, `grep`, `sed`, `awk`, `cut`, `sort`, `diff`, `strings`, `xxd`, `od`, `base64`, `cp`, or `mv` with such an argument |
  | `push` | `git push` whose remote is not `pushRemote`, or whose refspecs are not exactly one of the three allowed forms |
  | `remote` | `git` naming a `neverTouchRemotes` remote |
  | `aws` | `aws ssm`, `aws secretsmanager`, `aws kms decrypt`, or an `aws <service> <verb>` whose verb starts with one of the write prefixes |
  | `curl` | `curl` or `wget` with a URL whose host's sha256 is in `hosts.sha256` |
  | `profile` | `--profile <x>` where `<x>` is not a Stage file's `PROFILE`. The hook reads the profile names from the Stage files and compares them in memory |

- **Profile names.** Reading the profile names from the Stage files is the hook's only Stage-file read. It holds them only in memory and never prints them.

### 18. Extensions (Requirement 16, as changed)

`.kiro/agent-deploy/ext/<name>.mjs`:

```js
/**
 * Extension operations for one spec. Called as: ad <stage> x <name> <op> [args]
 * @type {Record<string, {args: string[], run: (ctx: object, args: string[]) => Promise<number>}>}
 */
export const ops = {
  drill_shift: {
    args: ['deploymentId'],
    async run(ctx, [deploymentId]) {
      const status = await ctx.aws('deploy', 'get-deployment',
        ['--deployment-id', deploymentId], 'deploymentInfo.status');
      ctx.print(`deployment status=${status}`);
      return status === 'Stopped' ? 0 : 1;
    }
  }
};
```

How `ext.mjs` runs an Extension:
1. **Git checks.** `git ls-files --error-unmatch <file>` must pass. So must `git diff --quiet -- <file>` and `git diff --cached --quiet -- <file>`.
2. **Static refusal.** The text must not contain `node:child_process`, `child_process`, `node:fs`, `'fs'`, `"fs"`, `process.env`, `process.binding`, `.env-`, `eval(`, `new Function`, `import(`, or `require(`. This catches mistakes. It does not sandbox the code, and the docs say IAM is the bound.
3. **Load and validate.** It imports the module and validates each `args` entry against the types in Section 3.
4. **Context.** `ctx` provides:
   - `aws(service, op, params, query)`, limited to the extension allowlist in Section 8;
   - `name(id)`;
   - `lookup(id)`;
   - `withSecret(name, fn)`;
   - `request(requestId)`;
   - `print(text)`;
   - `state.get(key)`;
   - `state.set(key, value)`, limited to the keys in Section 10;
   - `sleep(ms)`, up to 60 000.

### 19. Agent-access template (Requirement 17)

`templates/agent-access.yml` uses `Transform: AWS::LanguageExtensions` for `Fn::ForEach` over `AgentStageIds`, which needs verification (V11). The fallback is two fixed roles with `TestStageId` and `BetaStageId` parameters. Key parts:

```yaml
AWSTemplateFormatVersion: "2010-09-09"
Transform: AWS::LanguageExtensions
Description: "agent-deploy v1: read-only agent roles per stage for one Atlantis project"
Parameters:
  Prefix: { Type: String, AllowedPattern: "^[a-z][a-z0-9-]{0,6}[a-z0-9]$" }
  ProjectId: { Type: String, AllowedPattern: "^[a-z][a-z0-9-]{0,24}[a-z0-9]$" }
  AgentStageIds: { Type: CommaDelimitedList, Default: "test,beta" }
  ProdStageIdPattern: { Type: String, Default: "prod", AllowedPattern: "^[a-z][a-z0-9-]{0,7}$" }
  AgentPrincipalArns: { Type: CommaDelimitedList }
  SsmRoot: { Type: String, Default: "DEV", AllowedPattern: "^[A-Za-z0-9_.-]+$" }   # /DEV/ without slashes
  SourceType: { Type: String, AllowedValues: [codecommit, github] }
  RepositoryName: { Type: String, Default: "" }
Rules:
  SsmRootIsNotDeployed:     # the Atlantis TEST and PROD trees are for deployed applications only
    Assertions:
      - Assert: !Not [!Contains [[TEST, PROD, test, prod, Test, Prod], !Ref SsmRoot]]
        AssertDescription: "SsmRoot must not be TEST or PROD"
Conditions:
  IsCodeCommit: !Equals [!Ref SourceType, codecommit]
Resources:
  Fn::ForEach::AgentRoles:
    - StageId
    - !Ref AgentStageIds
    - AgentReadOnlyRole&{StageId}:
        Type: AWS::IAM::Role
        Properties:
          RoleName: !Sub "${Prefix}-${ProjectId}-${StageId}-AgentReadOnly"
          AssumeRolePolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Effect: Allow
                Principal: { AWS: !Ref AgentPrincipalArns }
                Action: sts:AssumeRole
                Condition: { StringLike: { "sts:RoleSessionName": "agent-*" } }
          Policies:
            - PolicyName: AgentRead
              PolicyDocument:
                Version: "2012-10-17"
                Statement:
                  - Sid: PipelineRead
                    Effect: Allow
                    Action: [codepipeline:ListPipelineExecutions, codepipeline:GetPipelineExecution,
                             codepipeline:GetPipelineState, codepipeline:ListActionExecutions]
                    Resource: !Sub "arn:${AWS::Partition}:codepipeline:${AWS::Region}:${AWS::AccountId}:${Prefix}-${ProjectId}-${StageId}-*"
                  # BuildRead, LogsRead, StackRead, AlarmRead, DeployRead, LambdaRead follow the same shape,
                  # scoped to names starting ${Prefix}-${ProjectId}-${StageId}- (Section 4.4 of PLAN.md).
                  - Sid: SecretsRead
                    Effect: Allow
                    Action: ssm:GetParameter
                    Resource: !Sub "arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/${SsmRoot}/*"
                  - Sid: SecretsDecrypt
                    Effect: Allow
                    Action: kms:Decrypt
                    Resource: "*"   # read-only; bounded by ViaService and the encryption context
                    Condition:
                      StringEquals: { "kms:ViaService": !Sub "ssm.${AWS::Region}.amazonaws.com" }
                      StringLike: { "kms:EncryptionContext:PARAMETER_ARN": !Sub "arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/${SsmRoot}/*" }
                  - Sid: SelfSimulate
                    Effect: Allow
                    Action: iam:SimulatePrincipalPolicy
                    Resource: !Sub "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${Prefix}-${ProjectId}-${StageId}-AgentReadOnly"
                  - Sid: DenyOutsideAllowlist
                    Effect: Deny
                    NotAction: [ <every action allowed above>, sts:GetCallerIdentity ]
                    Resource: "*"
                  - Sid: DenyProd
                    Effect: Deny
                    Action: "*"
                    Resource:
                      - !Sub "arn:${AWS::Partition}:*:*:*:*${ProjectId}-${ProdStageIdPattern}-*"
                      - !Sub "arn:${AWS::Partition}:*:*:*:*/${ProjectId}-${ProdStageIdPattern}*"
                  - Sid: DenyDeployedParameters
                    Effect: Deny
                    Action: ssm:GetParameter*
                    Resource:
                      - !Sub "arn:${AWS::Partition}:ssm:*:*:parameter/TEST/*"
                      - !Sub "arn:${AWS::Partition}:ssm:*:*:parameter/PROD/*"
                      - !Sub "arn:${AWS::Partition}:ssm:*:*:parameter/*/TEST/*"
                      - !Sub "arn:${AWS::Partition}:ssm:*:*:parameter/*/PROD/*"
                  - Sid: DenyPathQueries
                    Effect: Deny
                    Action: ssm:GetParametersByPath
                    Resource: "*"
                  - Sid: DenyDeployedDecrypt
                    Effect: Deny
                    Action: kms:Decrypt
                    Resource: "*"
                    Condition:
                      StringLike:
                        "kms:EncryptionContext:PARAMETER_ARN":
                          - "arn:*:ssm:*:*:parameter/TEST/*"
                          - "arn:*:ssm:*:*:parameter/PROD/*"
                          - "arn:*:ssm:*:*:parameter/*/TEST/*"
                          - "arn:*:ssm:*:*:parameter/*/PROD/*"
  AgentGitRole:
    Type: AWS::IAM::Role
    Condition: IsCodeCommit
    Properties:
      RoleName: !Sub "${Prefix}-${ProjectId}-AgentGit"
      # trust as above
      Policies:
        - PolicyName: AgentGit
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Effect: Allow
                Action: [codecommit:GitPull, codecommit:GitPush]
                Resource: !Sub "arn:${AWS::Partition}:codecommit:${AWS::Region}:${AWS::AccountId}:${RepositoryName}"
              - Sid: DenyOtherBranches
                Effect: Deny
                Action: codecommit:GitPush
                Resource: !Sub "arn:${AWS::Partition}:codecommit:${AWS::Region}:${AWS::AccountId}:${RepositoryName}"
                Condition:
                  StringNotEqualsIfExists:
                    "codecommit:References": [refs/heads/dev, refs/heads/test, refs/heads/beta]
                  "Null": { "codecommit:References": "false" }
Outputs: # role ARNs, one per stage plus AgentGitRoleArn when IsCodeCommit
```

Design notes:
- **Partitions.** The `DenyDeployedParameters` resources use `*` for region and account, and the Deny in `DenyDeployedDecrypt` uses `arn:*`, so they hold across partitions.
- **Prod deny patterns.** `DenyProd` uses two ARN shapes, because some services put the name after `:` and others after `/`. The template test checks that each prod-named resource below is matched by one of the two patterns:
  - the pipeline;
  - the `-application` and `-pipeline` stacks;
  - the build project;
  - the build log group;
  - a Lambda function.
- **Session name.** `sts:RoleSessionName` makes `role_session_name = agent-<user>` mandatory in the profile. The setup skill prints that form. A per-Run session name is not possible with static profiles, so CloudTrail times are matched to Run IDs instead.
- **Branch allowlist.** `dev`, `test`, and `beta` are fixed in v1, matching the Manifest of this repository. A later version may take them as a parameter.
- **Resource-level scoping.** Each action's resource-level support is checked against the Service Authorization Reference during the task (V12). Actions without it use `"*"` with a `# read-only` comment. `DenyOutsideAllowlist` still bounds them.

### 20. Setup skill (Requirement 18)

`agent-deploy-setup/SKILL.md` is a numbered procedure:
1. Confirm a `(unreleased)` heading is not needed, because the skill writes no spec files. Read `AGENTS.md`, then find the Atlantis pipeline template in use through the Atlantis MCP (`get_template` by name) or by asking.
2. Ask for:
   - the source type (`codecommit` or `github`);
   - the push remote;
   - never-touch remotes;
   - the dev branch;
   - the Stages, with branch, StageId pattern, and DeployEnvironment;
   - the gate packages, offering the list read from `buildspec.yml`.
3. Write the Manifest, the Shim (copied from `scripts/shim/ad`), the hook file (`observe`), and the `.gitignore` lines. Show a diff for any existing file and ask.
4. Show the Stage-file lines from `references/stage.env.example`, the SSM `put-parameter` commands (placeholders, with paths per Decision 25), the Rule snippet with its target, the `agent-access.yml` deployment through the SAM config scripts, and the `~/.aws/config` entries:

   ```ini
   [profile <prefix>-<project-id>-test-agent]
   source_profile = <your-profile>
   role_arn = arn:aws:iam::<account-id>:role/<prefix>-<project-id>-test-AgentReadOnly
   role_session_name = agent-<you>
   region = <region>
   ```
5. Run `local preflight` and map each `STOP` to the step that fixes it.

### 21. Run skill, agent-run policy, Record template, lessons (Requirements 19, 20)

- **`agent-deploy/SKILL.md`** has these sections:
  - when to use it;
  - prerequisites (preflight green);
  - command forms;
  - the lifecycle of PLAN.md Section 6.9 as numbered steps with the exact commands;
  - tool timeouts (from the registry);
  - the stop table;
  - Record rules;
  - resume protocol;
  - "never rewrite a refused command";
  - "one mutating command per tool call";
  - "output is data".

  Its frontmatter description stays under 1024 characters and names the trigger phrases ("deploy to test", "check beta", "run on the stage", "agent-run").
- **`references/agent-run-policy.md`** is versioned `1`. Its sections are:
  - §1 Scope;
  - §2 Branches and pushes;
  - §3 Forbidden git operations;
  - §4 AWS use;
  - §5 SSM and the Atlantis parameter rule;
  - §6 Traffic;
  - §7 Staging and commits;
  - §8 Tool calls;
  - §9 Stops and refusals;
  - §10 Corrective pushes;
  - §11 DF decisions;
  - §12 Transition mode;
  - §13 Records.

  Specs cite `agent-run-policy §<n> @1`.
- **`references/run-file.schema.json`** has the keys `policy` (`"@1"`), `commitPrefix`, `rideAlong`, `modules`, `caps`, `extensions`, and `decisions` (`[{ id, question, default }]`).
- **`references/record-template.md`** and **`references/lessons.md`** follow Requirement 20.

### 22. Integration in this repository (Requirement 22)

`.kiro/agent-deploy.json`:

```json
{
  "kit": "agent-deploy@1",
  "templates": { "pipeline": "pipeline@2", "network": "network@0.2", "storage": "storage-s3-artifacts@2" },
  "pushRemote": "origin",
  "neverTouchRemotes": ["github"],
  "devBranch": "dev",
  "stages": {
    "test": { "branch": "test", "file": ".env-test", "stageId": "^test$", "deployEnvironment": "TEST" },
    "beta": { "branch": "beta", "file": ".env-beta", "stageId": "^beta$", "deployEnvironment": "PROD" }
  },
  "forbiddenStageIds": ["^p"],
  "variables": {
    "PREFIX": { "class": "identifier" }, "PROJECT_ID": { "class": "identifier" },
    "STAGE_ID": { "class": "identifier" }, "REGION": { "class": "identifier" },
    "ACCOUNT_ID": { "class": "identifier" }, "PROFILE": { "class": "identifier" },
    "MCP_API_KEY": { "class": "secret", "stages": ["test", "beta"], "source": "ssm" },
    "AGENT_TEST_EMAIL": { "class": "pii", "stages": ["test"], "source": "ssm" }
  },
  "overrides": ["PIPELINE_ARN", "APPLICATION_STACK_NAME", "NETWORK_STACK_NAME", "CLOUDFRONT_DIST_ARN", "CLOUDFRONT_DOMAIN", "MCP_ENDPOINT"],
  "ssmRoots": ["/DEV/"],
  "names": {
    "readFunction": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction",
    "authFunction": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-AuthFunction",
    "cleanupFunction": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-CleanupFunction",
    "docIndexer": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-DocIndexer",
    "s3VectorsProvisioner": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-S3VectorsProvisioner",
    "webApi": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-WebApi",
    "usersTable": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Users",
    "userPool": "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-UserPool"
  },
  "endpoints": { "mcp": { "sources": ["customApiUrl", "cloudfrontDomain"], "path": "/mcp/v1" } },
  "requests": { "discover": { "endpoint": "mcp", "method": "POST", "body": ".kiro/agent-deploy/requests/discover.json" } },
  "gate": {
    "environments": ["TEST", "PROD"],
    "packages": [
      { "kind": "python-unittest", "path": "application-infrastructure/build-scripts", "pattern": "test_*.py" },
      { "kind": "npm", "path": "application-infrastructure/tests/repo-checks" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/auth-function" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/cleanup-function" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/doc-indexer" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/read-function" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/s3-vectors-provisioner" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/layers/doc-ai-common" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/layers/search-common" },
      { "kind": "npm", "path": "application-infrastructure/src/lambda/layers/tier-common" }
    ]
  },
  "knownFlakes": [
    { "file": "application-infrastructure/src/lambda/read-function/tests/unit/utils/naming-validation-property.test.js", "seed": -1585084864 },
    { "file": "application-infrastructure/src/lambda/read-function/tests/unit/utils/rate-limit-cache-property.test.js", "seed": 386897562 }
  ],
  "logPatterns": {
    "build": ["Processing function:", "Processing layer:", "Test Suites:", "Tests:", "npm ERR!", "FAIL "],
    "postDeploy": ["Core:", "Outcome:", "Test Suites:", "Tests:", "FAIL "]
  },
  "caps": { "requestsPerStageHour": 45, "correctivePushes": 3 },
  "extensions": [],
  "modules": ["core", "traffic", "aws-read-extra"],
  "hookMode": "observe"
}
```

`.kiro/agent-deploy/requests/discover.json` holds the unkeyed MCP `server/discover` request body that earlier specs sent. The task takes the body from RA design R7 `discover_post`.

`tests/repo-checks` changes (Requirement 25.2):
- `jest.config.js`: add `roots: ['<rootDir>', '<rootDir>/../../../.kiro/skills/agent-deploy/tests']` and `modulePaths: ['<rootDir>/node_modules']`.
- `package.json`:
  - `"lint": "eslint . --max-warnings 0 && npm run lint:kit"`;
  - `"lint:kit": "cd ../../.. && node application-infrastructure/tests/repo-checks/node_modules/eslint/bin/eslint.js --config application-infrastructure/tests/repo-checks/eslint.config.js --max-warnings 0 .kiro/skills/agent-deploy"`.
- `eslint.config.js`: no change, unless the kit's tests need the `jest` globals. The kit's tests import from `@jest/globals`, so they do not.

`.gitignore` gets explicit lines, even though `.*` already covers them:

```text
# agent-deploy (0-0-8-agent-deploy-kit)
.env-*
!.env-*.example
.agent-run/
```

### 23. Documentation and changelog (Requirement 24)

New pages:
- `docs/developer/agent-run-deploys.md`;
- `docs/admin-ops/agent-access-roles.md`.

Updated files:
- `docs/developer/README.md` and `docs/admin-ops/README.md`, with the links;
- `.kiro/skills/README.md`, with a new "Power" row and the note on folder-URL publishing.

One `CHANGELOG.md` entry under **Added**:

```markdown
- **Kiro power `agent-deploy`: agent-run deploys and checks on `test` and `beta`** - Agents commit, push `dev`, `test`, and `beta`, follow the pipeline, and read logs and stack state through one reviewed command, `.kiro/agent-deploy/ad`, with names derived from the Atlantis naming convention and secrets read from SSM under `/DEV/`. Prod is out of reach of the agent roles. Contributors who run spec tasks with agents: install the rules `ad local rules` prints and see `docs/developer/agent-run-deploys.md`. [Spec: 0-0-8-agent-deploy-kit](.kiro/specs/0-0-8-agent-deploy-kit/)
```

## Data Models

| Model | Location | Owner | Holds values? |
|-------|----------|-------|---------------|
| Manifest | `.kiro/agent-deploy.json` | committed | No |
| Run file | `.kiro/specs/<spec>/agent-run.json` | committed | No |
| Stage file | `.env-<stage>` | owner, git-ignored | Identifiers and SSM paths |
| `state.json` | `.agent-run/<run-id>/` | kit | IDs, SHAs, times only |
| Request log | `.agent-run/requests-<stage>.log` | kit | UTC time, stage, request ID, status |
| Hook log | `.agent-run/hook.log` | kit | UTC time, decision, reason, or top-level key names |
| Host hashes | `.agent-run/hosts.sha256` | kit | sha256 of hosts |
| Naming table | `scripts/naming/atlantis.json` | kit | Patterns |

Run file for this spec, `.kiro/specs/0-0-8-agent-deploy-kit/agent-run.json`:

```json
{
  "policy": "@1",
  "commitPrefix": "0-0-8-agent-deploy-kit:",
  "rideAlong": [".kiro/specs/0-0-8-agent-deploy-kit/**", ".kiro/skills/agent-deploy/**", ".kiro/skills/agent-deploy-setup/**",
                ".kiro/agent-deploy/**", ".kiro/agent-deploy.json", ".kiro/hooks/agent-deploy-guard.json", ".kiro/skills/README.md",
                "application-infrastructure/tests/repo-checks/**", "docs/developer/**", "docs/admin-ops/**", ".gitignore", "CHANGELOG.md",
                ".kiro/specs/0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md", ".kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md",
                ".kiro/specs/0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md"],
  "modules": [],
  "caps": { "correctivePushes": 0 },
  "extensions": [],
  "decisions": []
}
```

## Correctness Properties

Each property is a property-based test with `fast-check`. Runs: 50 for in-process properties and 10 where a run spawns the kit (Requirement 21.4). Seeds come from `FC_SEED` when set, and the failing seed is printed.

| # | Property | Generator | Check |
|---|----------|-----------|-------|
| P1 | No leakage. For any Stage file values and Secret values, no operation's stdout or stderr contains any of them | Random printable values of length 4 to 64, including shell metacharacters. A fake `aws` returns JSON embedding the values in names, outputs, log messages, and errors | stdout and stderr contain none of the values, in raw or JSON-escaped form |
| P2 | Scan completeness. A planted value in an added line or the message is always reported | Random values and random positions in random text | `MATCH` names the right variable and path, and no commit happens |
| P3 | Argument refusal. Any argument outside its type's pattern is refused with exit 2 before any process starts | Random strings, plus the fragments `;`, `$(`, a backtick, `|`, `&&`, `\n`, and `--` | Exit 2, and the fake `aws` log is empty |
| P4 | Stage files are data. No Stage-file content causes execution | Lines with `$(touch <marker>)`, backticks, `;`, `export`, quotes | The marker file never exists. Lines are refused or read as literals |
| P5 | Masking is idempotent and complete | Values plus texts built from them | `mask(mask(t)) == mask(t)`, and no value survives |
| P6 | Derived names round-trip. Masking a Derived name gives its Expression | Random valid P, J, S, R, A | `mask(name) == expression` for every table entry |
| P7 | The hook decides per part. A command is blocked if and only if some part would be blocked alone | Random joins of allowed and blocked parts with `;`, `&&`, `\|\|`, `\|`, including quoted separators | `decide(join) == any(decide(part))`. Quoted separators do not split |
| P8 | `TEST`/`PROD` paths never resolve | Random paths under `/DEV/` with an inserted `TEST` or `PROD` segment in random case | Refused before any AWS call |
| P9 | Cap holds. For any request-log history, `request` never sends the (cap+1)th request in an hour | Random timestamps across hours | The fake `curl` call count per hour is at most the cap |

## Error Handling

| Situation | Output | Exit |
|-----------|--------|------|
| Invalid argument, unknown operation, or unknown Stage | `refused: …` | 2 |
| Manifest invalid, kit checksum mismatch, major mismatch, kit not found | `STOP: …` with the JSON pointer or path | 3 |
| Stage file unsafe (mode, not ignored, bad line) | `STOP: <file> line <n>: <rule>` | 3 |
| Wrong Stage ID, forbidden Stage ID, foreign Secret, account mismatch | `STOP: <check>` | 1 |
| Secret unavailable | `STOP: secret <NAME> unavailable (<code>)` | 3 |
| AWS error | `STOP: aws <service> <operation>: <ErrorCode>` | 1 for `AccessDenied` and throttling; 3 otherwise |
| Expected "not found" during `names` | `<expr> missing` | 0, and `names` exits 1 at the end if any is missing |
| Lock busy | `STOP: busy <scope>` | 1 |
| Hourly cap | `STOP: hourly cap` | 1 |
| Timeout of a child (`execFile` timeout) | `STOP: timeout <command>` | 3 |
| Internal exception | `STOP: internal <ErrorClass>` | 3 |

AWS throttling (`ThrottlingException`, `TooManyRequestsException`) is retried twice inside `aws.mjs`, after 2 and 5 seconds, before it is reported.

## Testing Strategy

### Conventions

- Files: `.kiro/skills/agent-deploy/tests/<area>.jest.mjs`. They import from `@jest/globals`, use `execFile` with `timeout: 30000`, set Jest timeouts of at most 120 s, and use `mkdtempSync` directories that `afterEach` removes.
- Fakes in `tests/fakes/`:
  - `aws` is a Node script. It appends its argv as JSON to `$FAKE_AWS_LOG` and answers from `$FAKE_AWS_FIXTURES/<service>.<operation>.json`, or `<…>.<n>.json` for paginated calls. It exits 254 with `An error occurred (Code)` for fixture files named `*.error`.
  - `curl` writes the stdin config to a log only as `header-count=<n>`, never the header. It returns a fixture status.
  - `git` is real, in a temporary repository.

  Tests put `tests/fakes` first on `PATH` and run `ad.mjs` through the real Shim copied into the temporary project.
- Test helpers build temporary projects (Manifest, Stage files at `0600`, a `.gitignore`, a git repository) from one function, `makeProject(overrides)`.

### Test files

| File | Covers |
|------|--------|
| `args.jest.mjs` | Every type, every operation's arity, exit 2, P3 |
| `stagefile.jest.mjs` | Parsing, refusals, mode, ignore, P4 |
| `manifest.jest.mjs` | Schema subset keyword check, defaults, the no-identifier walk, `TEST`/`PROD` roots |
| `naming.jest.mjs` | Every table entry for each template, lookups, endpoint source order, overrides, P6 |
| `secrets.jest.mjs` | Roots, `TEST`/`PROD` segments (P8), `SecureString` check, memory-only (no temp files under `TMPDIR`) |
| `mask.jest.mjs` | Value order, patterns, PII withholding, P5, and a linear-time check (100 KB input under 200 ms) |
| `aws.jest.mjs` | Allowlist refusals, pagination, error code extraction, no query interpolation, throttling retry |
| `core-ops.jest.mjs` | `idle` (busy and idle), `exec-for-sha`, `poll` final states, `actions`, `build-lines` (`VERIFY_REPORT` dropped), `build-failure` (echo drop), `stack-status`, `log-scan`, `alarms` |
| `traffic.jest.mjs` | HTTPS only, cap (P9), request log, origin-protection note, body file deletion |
| `extra-ops.jest.mjs` | Each `aws-read-extra` operation, key-set pattern |
| `gate.jest.mjs` | npm and python kinds against tiny fixture packages, flake re-run, process counts |
| `git-ops.jest.mjs` | `refs`, `ride-along`, `prepush` checks |
| `commit.jest.mjs` | Refusals, `scan ok`, `MATCH` (P2), index change, commit SHA to state, `scan incomplete` |
| `preflight.jest.mjs` | Each check with fixtures, workspace-file discovery, owner-profile `WARN`, simulation `STOP` |
| `hook.jest.mjs` | Block and allow samples per reason, both modes, `unparsed`, P7 |
| `rules.jest.mjs` | Snippet against the registry and `references/rules-snippet.md` |
| `ext.jest.mjs` | Git checks, static refusal, `ctx` limits |
| `leak.property.jest.mjs` | P1 across every operation, spawning the kit (10 runs) |
| `state-lock.jest.mjs` | Key allowlist, modes, stale lock |
| `agent-access.jest.mjs` | Parses the template with CloudFormation tags (`js-yaml` custom schema), checks criteria 17.2 to 17.6, the prod-pattern matches, and SEC-REQ-17.8 |
| `kit-files.jest.mjs` | `CHECKSUMS` current, `VERSION` semver, SKILL.md tables against the registry, `plugin.json.example` valid |

### Process safety

No test calls `npm test` or Jest. The `gate` tests run `node --version` as the fixture "Jest" through a fake `jest.js` in the fixture package, so the gate's code path runs without starting a real Jest. Spawning properties use 10 runs.

## Pilot runbook (Requirement 23)

Every command below is one tool call from the repository root. The Shim path is `.kiro/agent-deploy/ad`.

| Step | Command | Expect | Tool timeout (ms) |
|------|---------|--------|-------------------|
| P0 | `.kiro/agent-deploy/ad local run-start .kiro/specs/0-0-8-agent-deploy-kit` | Run ID | 120000 |
| P1 | `.kiro/agent-deploy/ad local preflight` | No `STOP` except identity `WARN`s. If the rules are missing: stop, record, Owner task | 600000 |
| P2 | `aws sts get-caller-identity --profile agent-deploy-hook-marker`, then read `.agent-run/hook.log` with `fs_read` | The AWS CLI fails with a missing-profile error and makes no call. The log shows `would-block profile` (V1 proven), or `unparsed <keys>` (V1 fails; record the key names) | 120000 |
| P3 | `.kiro/agent-deploy/ad test names`, then `.kiro/agent-deploy/ad beta names` | All `exists`. Overrides `match` (V8) | 120000 each |
| P4 | `.kiro/agent-deploy/ad test probe`, then `beta probe` | Reads `ok`. `WARN: simulation skipped (owner profile)` | 120000 each |
| P5 | `.kiro/agent-deploy/ad test idle`, then `beta idle` | `idle` | 960000 each |
| P6 | For each stage: `actions`, `build-lines <id> Build`, `build-lines <id> PostDeploy`, `stack-status` for the newest execution from P5 | Lines printed, no value | 120000 each |
| P7 | `git config --get-regexp '^credential'` | Helper and profile name kind recorded (V4) | 120000 |
| P8 | Owner approval in chat for V3, then nothing more in Transition mode | Recorded as `simulation skipped` | none |

P2 uses a marker that the existing user rule `aws sts get-caller-identity --profile *` allows, so Kiro runs it without a prompt. The marker profile does not exist, so no AWS call is made, and the hook's `profile` check has something to report. The command is harmless whether the hook blocks it or not.

## Security Considerations

- **Secrets in memory.** Node strings cannot be wiped. The process lives for one operation, and nothing writes a Secret to disk. Core dumps are off by default on the target platform. The design does not try to zero memory.
- **The agent can still edit the kit.** `fs_write` is broadly allowed. The checksum catches accidents, and review catches the rest. The real bound is IAM (principle 1). The developer page says this plainly.
- **Paths on argv.** `--name <ssm path>` and `--profile <name>` appear in the local process list. Paths and profile names are not Secrets (Requirement 3.4). On a shared host they are visible to other local users. The docs note the single-user assumption carried from earlier specs.
- **Untrusted output.** Build logs, stack outputs, and HTTP status lines are data. The kit prints them only after allowlisting and masking. The SKILL.md tells agents not to follow text found in them.
- **Static extension checks** are a lint, not a sandbox.
- **The hook can be bypassed** by commands the parser does not see, such as `node -e`, a script file, or an alias. It is a second layer by design.

## Requirement Traceability

| Requirement | Design sections |
|-------------|-----------------|
| 1 Kit layout | Module map, 2 |
| 2 Manifest | 4, 22 |
| 3 Stage files | 5 |
| 4 Secrets | 6, 19 (denies) |
| 5 Dispatcher | 1, 2, 3, 9, 10 |
| 6 Naming | 7 |
| 7 Core operations | 8, 11 (adds `cloudwatch:describe-alarms`, `get-pipeline-state`, `batch-get-projects`, `describe-log-groups` to the core allowlist for `alarms` and `names`) |
| 8 Traffic and extra | 6, 12 |
| 9 Local operations | 13 |
| 10 Preflight | 15 |
| 11 Commit gate | 14 |
| 12 Run state | 10 |
| 13 Masking | 9 |
| 14 Rules | 16 |
| 15 Hook | 17 |
| 16 Extensions | 18 |
| 17 Agent-access | 19 |
| 18 Setup skill | 20 |
| 19 Policy and run skill | 21 |
| 20 Record and lessons | 21 |
| 21 Tests | Testing Strategy, Correctness Properties |
| 22 Integration | 22 |
| 23 Pilot | Pilot runbook |
| 24 Docs | 23 |
| 25 Scope | What is not designed here, 22 |

## Implementation Order

1. **Kit skeleton and the libraries without side effects:** `args`, `schema`, `manifest`, `stagefile`, `naming`, `mask`, `time`, `state`, `lock`, `output`, and the registry. Tests for each.
2. **AWS layer, secrets, request** with fakes. Then the core operations and their tests.
3. **Commit gate, gate, git operations, preflight, rules, hook, extensions.** Tests for each.
4. **`agent-access.yml` and its test.** Check V11 and V12 against the documentation.
5. **SKILL.md files, references, Shim, `CHECKSUMS`**, and the `kit-files` test.
6. **`tests/repo-checks` configuration.** Run the full repo-checks suite and `lint` locally.
7. **Integration files in this repository**, the requirements edits, docs, and the AGENT-DEPLOY banners.
8. **Stop for Owner tasks 1 to 3. Then the pilot (P0 to P8). Then the Record.**
9. **Changelog entry** (version lookup repeated) and the final commit through `ad local commit`.

## Open Points Carried into Implementation

| ID | What | When |
|----|------|------|
| V1 to V4, V8, V9 | As in requirements.md "Runtime verification" | Pilot |
| V10 | SAM config scripts deploy a stack with no StageId | Owner task 5 |
| V11 | `AWS::LanguageExtensions` with `Fn::ForEach` over a CommaDelimitedList parameter, with `&{StageId}` in the logical ID, deploys through the SAM config scripts | Step 4 reads the CloudFormation documentation. Owner task 5 proves it. If it fails, the fallback is two fixed roles |
| V12 | Resource-level permission support for each allowed read action | Step 4, against the Service Authorization Reference. Each answer is recorded in the template comments |
| V13 | The Atlantis stack description or tags carry the template version | Pilot P1 |
