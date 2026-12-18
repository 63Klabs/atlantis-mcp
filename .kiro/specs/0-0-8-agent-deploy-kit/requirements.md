# Requirements Document

## Introduction

**Agents get one reviewed, reusable kit for deploying to and checking Atlantis `test` and `beta` stages, with prod out of reach.** Six specs in this repository each rebuilt the method. Each time an agent wrote a runbook in `/tmp`, the owner added 30 to 55 permission rules, and the spec repeated its authority and secret rules. This feature replaces that with the `agent-deploy` kit:

- a versioned `ad` executable that runs each stage operation in a clean child process;
- resource names derived from the Atlantis naming convention;
- secrets read from SSM Parameter Store;
- a committed project manifest;
- three generated Kiro rules and a guard hook;
- an `agent-access.yml` template for per-stage agent roles;
- a preflight, a Record template, and a standard agent-run policy that specs cite.

The kit is built in this repository under `.kiro/skills/`. It is wired into this repository and proven by a read-only pilot on `test` and `beta`. Publishing it as a Kiro power in `63Klabs/atlantis-with-kiro-ai` is an Owner task.

See [PLAN.md](PLAN.md) for the evidence, the review, and the locked Decisions 1 to 29 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ. This spec has no `SPEC.md`; PLAN.md quotes the owner's request.

### Guiding constraints

1. **Prod is never read or written.** The boundary is the AWS identity and the git host. Kiro rules and instructions are second layers (Decisions 5, 6, 16).
2. **No MCP server, no public registry.** Discovery goes through the existing Atlantis MCP, which is spin-off S1 (Decisions 14, 27).
3. **Atlantis-specific, Kiro-first, Linux-first.** Generic and cross-platform only where it costs little (Decision 1).
4. **Agents cannot write permission files.** The kit prints rules and checks them, and a person installs them (Decision 20).
5. **Existing conventions.** These apply:
   - `AGENTS.md` sections 2, 3.2, 3.3, 6, and 9;
   - Jest only, run through the binary under `timeout`, never `npm test` from inside a test;
   - `execFile`, never `exec`, and `>!` security comments (secure-coding steering);
   - the Markdown documentation standards and the application changelog convention.

### Decisions carried forward from PLAN.md

| # | Decision | Requirements |
|---|----------|--------------|
| 1 | Atlantis projects (CodeCommit and GitHub sources), Kiro IDE and CLI, Linux first. Derive names from Atlantis naming | 6, 7 |
| 2 | Reviewed `ad` executable, generated rules, guard hook. No MCP server. Small agent-written code per project | 1, 5, 15, 16 |
| 3 | Kiro power with two Agent Skills. Hook installed into each project's `.kiro/hooks/` | 1, 18, 24 |
| 4 | Build here under `.kiro/skills/`, tested in the Build stage. Publish after the pilot | 1, 21, 24 |
| 5 | Per-stage agent roles for unattended runs. Owner profiles as a transition | 10, 17, 22 |
| 6 | `main` blocked on the git host through a separate agent git identity | 17 |
| 7 | Three Kiro rules (`local`, `test`, `beta`) plus the hook | 14 |
| 8 | `approve-for-me` stays on | 19 |
| 9 | Carried values in `.agent-run/<run-id>/state.json`, and printed | 12 |
| 10 | v1 modules `core`, `traffic`, `aws-read-extra`. `live-user` later. Drills are extensions | 8, 25 |
| 11 | `.env-<stage>` at the repository root, dotenv format, parsed and never sourced | 3 |
| 12 | Specs cite a versioned agent-run policy and write only differences in `agent-run.json` | 19 |
| 13 | Read-only pilot first | 23 |
| 14 | No new MCP server. Atlantis MCP for discovery | 25 |
| 15 | S2 folded into migration. S3 separate. S4 fixed. S5 note | 22, 25 |
| 16 | `test` and `beta` only. Prod never read or written | 5, 10, 17 |
| 17 | Branch order `dev → test → beta`. No `main`, no never-touch remote, no history rewrite | 9, 14, 15, 19 |
| 18 | Values and secrets never printed, recorded, or committed. Commit scan | 4, 11, 13 |
| 19 | A refused or prompting command stops the run | 19, 20 |
| 20 | People install rules. Jest through the binary | 14, 21 |
| 21 | SSM reads only inside `ad`, under the manifest's roots | 4, 14, 15 |
| 22 | `agent-access.yml` deployed by an administrator as `P-J-agent-access` | 17, 22 |
| 23 | Transition: reads at once. Pushes after S2 and a proven hook | 10, 15, 22 |
| 24 | The manifest holds no identifiers | 2 |
| 25 | One SSM reference per variable, default root `/DEV/` | 3, 4 |
| 26 | GitHub sources through `template-pipeline-github` and CodeConnections | 6, 17 |
| 27 | Install from the GitHub folder URL. No public registry | 24, 25 |
| 28 | The flaky tests are fixed in a separate spec | 25 |
| 29 | Extensions are committed, read-only, and refused when modified | 16 |

### Differences from PLAN.md

None in substance. PLAN.md Section 6.1 lists `references/iam-agent-role.json`. After Decision 22, the policy lives in `templates/agent-access.yml`, and these requirements use that file only.

### Additions beyond PLAN.md

- **Hook modes.** The guard hook has an `observe` mode and an `enforce` mode, set in the manifest (Requirement 15.6). The command field the IDE passes to the hook is not confirmed (V1). In `observe` mode a wrong field name logs instead of blocking every shell command. Decision 23 only allows pushes after `enforce` is proven.
- **Explicit deny by `NotAction`.** Each agent stage role denies every action outside its allowlist (Requirement 17.4). This makes the allowlist hold even if someone attaches another policy to the role.
- **Git role branch allowlist.** The CodeCommit git role denies pushes to every branch except the manifest's dev and stage branches, not only to `main` (Requirement 17.6).
- **The commit scan makes AWS reads.** Secrets live in SSM and some values come from stack outputs, so `local commit` resolves them in each stage's child process. If a stage cannot be reached, the commit stops (Requirement 11.5).
- **Exit codes, locks, and argument patterns** are fixed in Requirement 5, so that rules, tests, and the skill can depend on them.
- **This spec's own authority.** The implementing agent may commit on `dev` only through `ad local commit`, and never pushes (Requirement 23).

## Glossary

- **Kit**: the `agent-deploy` and `agent-deploy-setup` skills under `.kiro/skills/`, with their `scripts/`, `references/`, `templates/`, and `tests/`.
- **Kit version**: the semver version in `.kiro/skills/agent-deploy/scripts/VERSION`.
- **`ad`**: the kit's entry point, `.kiro/skills/agent-deploy/scripts/ad.mjs`, always run through the Shim.
- **Shim**: `.kiro/agent-deploy/ad` in a Consuming project. It finds the Kit, checks its checksum, and runs `ad`.
- **Consuming project**: a repository that uses the Kit, this one included.
- **Manifest**: `.kiro/agent-deploy.json` in a Consuming project. Committed, and holds no identifiers.
- **Stage**: a stage the Manifest lists (here `test` and `beta`). **Prod stage**: any stage whose StageId matches a `forbiddenStageIds` pattern (default `^p`).
- **Stage file**: the git-ignored dotenv file for one Stage (here `.env-test`, `.env-beta`).
- **Identifier**: a Stage file value of class `identifier` (Prefix, ProjectId, StageId, Region, AccountId, profile).
- **Secret**: a value of class `secret` or `pii`.
- **Secret reference**: a Stage file value of the form `ssm:<path>`.
- **SSM root**: a path prefix in the Manifest's `ssmRoots` (default `/DEV/`).
- **Clean child process**: a process that `ad` starts with an environment holding only `PATH`, `HOME`, `LANG`, `TMPDIR`, and the values `ad` sets.
- **Stage operation**: `ad <stage> <op> [args]`. **Local operation**: `ad local <op> [args]`.
- **Naming table**: `scripts/naming/atlantis.json`. It holds name patterns per Atlantis template and major version.
- **Derived name**: a name built from the Naming table and Identifiers. **Lookup value**: a value read from a stack output.
- **Expression**: a name written with placeholders, for example `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline`.
- **Run**: one agent session of work under one Run ID (`YYYYMMDDtHHMMSSz`, UTC). **Run state**: `.agent-run/<run-id>/`.
- **Record**: a spec's `VERIFICATION.md`.
- **Agent-run policy**: `.kiro/skills/agent-deploy/references/agent-run-policy.md`.
- **Run file**: `.kiro/specs/<spec>/agent-run.json`.
- **Rule snippet**: the Kiro permission rules that `ad local rules` prints.
- **Guard hook**: `.kiro/hooks/agent-deploy-guard.json` and the script it runs.
- **Extension**: a committed ES module in `.kiro/agent-deploy/ext/`.
- **Agent-access template**: `.kiro/skills/agent-deploy/templates/agent-access.yml`.
- **Agent profile**: an AWS CLI profile that assumes an agent role. **Owner profile**: any other profile.
- **Transition mode**: running with an Owner profile (Decision 5).
- **Owner**: the repository owner. **Implementing agent**: the agent that executes this spec's `tasks.md`.
- **P, J, S, R, A**: Prefix, ProjectId, StageId, Region, AccountId.

## Requirements

### Requirement 1: Kit layout, packaging, and versioning

**User Story:** As a maintainer of several Atlantis projects, I want one versioned kit that installs as a Kiro power, so that every project uses the same reviewed code (Decisions 2, 3, 4).

#### Acceptance Criteria

1. THE Kit SHALL consist of two skill folders, `.kiro/skills/agent-deploy/` and `.kiro/skills/agent-deploy-setup/`. Each SHALL hold a `SKILL.md` whose `name` equals its folder name and whose `name` and `description` are within 64 and 1024 characters, so that `tests/repo-checks/skill-format-conformance.property.test.js` passes.
2. `.kiro/skills/agent-deploy/` SHALL contain `scripts/` (`ad.mjs`, `VERSION`, `CHECKSUMS`, `lib/*.mjs`, `naming/atlantis.json`, `modules/core.mjs`, `modules/local.mjs`, `modules/traffic.mjs`, `modules/aws-read-extra.mjs`, `hooks/pretooluse-guard.mjs`, `shim/ad`), `references/` (`manifest.schema.json`, `run-file.schema.json`, `agent-run-policy.md`, `record-template.md`, `lessons.md`, `rules-snippet.md`, `stage.env.example`), `templates/agent-access.yml`, and `tests/`. The Shim is the only bash file; every operation is a Node module (design.md, "Changes made to requirements.md").
3. THE Kit SHALL be laid out so that copying both skill folders under `powers/agent-deploy/skills/` next to a `plugin.json` in the Agent Plugins format makes a Kiro power with no file changes. `.kiro/skills/agent-deploy/references/plugin.json.example` SHALL hold that `plugin.json`.
4. `scripts/VERSION` SHALL hold a semver version. A change to an operation's name, arguments, or output fields SHALL raise the major version. `scripts/CHECKSUMS` SHALL list the SHA-256 of every file under `scripts/` except itself, and a test SHALL fail when it is out of date.
5. THE Kit's runtime SHALL need only `bash` 4.4 or later (for the Shim), `node` 20 or later, `git`, the AWS CLI v2, `curl`, and, for the gate's Python entries, `python3`. It SHALL install no npm package at runtime, and every Kit module SHALL use only Node built-in modules.
6. THE Kit SHALL target Linux. Time and date arithmetic SHALL run in Node (`lib/time.mjs`), not in GNU `date -d`, so that the remaining GNU-only use is limited to what `local selftest` reports (V6).

### Requirement 2: Project manifest

**User Story:** As a maintainer, I want one committed file to describe how a project's stages work, with no identifiers in it, so that public repositories can use the kit (Decisions 1, 24).

#### Acceptance Criteria

1. THE Manifest SHALL validate against `references/manifest.schema.json` (JSON Schema draft 2020-12). `ad` SHALL refuse every operation except `local preflight` and `local rules` when it does not validate, and print each failing JSON pointer.
2. THE Manifest SHALL hold these keys:
   - `kit`: the major version, `agent-deploy@<n>`;
   - `templates`: the Atlantis template and major version for `pipeline`, `network`, and `storage`;
   - `pushRemote` and `neverTouchRemotes`;
   - `devBranch`;
   - `stages`: for each Stage, `branch`, `file`, `stageId` pattern, and `deployEnvironment`;
   - `forbiddenStageIds`;
   - `variables`: names with a class (`identifier`, `secret`, `pii`), the Stages each applies to, and whether it comes from SSM;
   - `ssmRoots`;
   - `endpoints`: for each name, an ordered list of sources (a stack kind and output name, or a fixed Lookup value such as `cloudfrontDomain`) and a fixed path. The first source that exists wins, and `https://` plus that host plus the path is the URL;
   - `requests`: for each request ID, an endpoint, a method, and a body file;
   - `gate`: environments, and packages, each `{kind: npm, path}` or `{kind: python-unittest, path, pattern}`;
   - `overrides`: the old Stage-file names that may still appear as overrides;
   - `knownFlakes`: test file and seed;
   - `caps`: `requestsPerStageHour`, `correctivePushes`;
   - `logPatterns`: named pattern sets;
   - `names`: project name patterns (Requirement 6.4);
   - `extensions`: Extension names (Requirement 16.1);
   - `namespaces`, `dimensionSets`, `keySets`: the sets that module `aws-read-extra` accepts (Requirement 8.4);
   - `modules`;
   - `hookMode` (`observe` or `enforce`).
3. THE Manifest SHALL NOT hold a Prefix, ProjectId, Region, AccountId, profile name, ARN, domain, or URL. The schema SHALL reject a string that matches a 12-digit number, an ARN (`^arn:`), or a URL (`^https?://`) anywhere except `requests.*.body` file paths.
4. THE Manifest SHALL be the single source for the variable list. The Rule snippet, the Guard hook's tables, the commit scan's value list, and the names check SHALL read it at run time, and SHALL NOT keep a copy.

### Requirement 3: Stage files

**User Story:** As the owner, I want small stage files that hold only identifiers and secret references, and that no tool runs as code, so that they stay easy to read and safe (Decisions 11, 25).

#### Acceptance Criteria

1. A Stage file SHALL be a dotenv file of `NAME=value` lines, blank lines, and `#` comment lines. `ad` SHALL parse it in `lib/stagefile.mjs` and SHALL NOT `source` or `eval` it.
   1.1. SEC-REQ-3.1 [SECURITY: no code execution from data] IF a line is not blank, not a comment, and does not match `^[A-Z][A-Z0-9_]*=[^\n]*$`, or IF a value contains `$(`, a backtick, or an unquoted `;`, THEN `ad` SHALL refuse the Stage file and print the line number only.
2. A Stage file SHALL define `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `ACCOUNT_ID`, and `PROFILE`, plus each Secret the Manifest assigns to that Stage. It MAY define an override for a Derived name or Lookup value that the Manifest lists. `ad` SHALL then print `override: <NAME>` once per operation.
3. EVERY Secret SHALL be a Secret reference `ssm:<path>`. WHERE a Secret holds anything else, `ad` SHALL refuse the Stage file and print `STOP: <NAME> must be an ssm: reference`.
4. A Secret reference's path SHALL start with one of the Manifest's SSM roots, match `^/[A-Za-z0-9_.\-/]+$`, and contain no `..`. For a project's own secrets, the setup skill SHALL write the Atlantis parameter convention `${ParameterStoreHierarchy}DEV/${PREFIX}-${PROJECT_ID}-${STAGE_ID}/<VARIABLE_NAME>`, which is `/DEV/P-J-S/<VARIABLE_NAME>` when the hierarchy is `/`. A path outside that convention under an SSM root, such as a key shared across projects, SHALL also be accepted.
5. `ad` SHALL refuse a Stage file that is not ignored by git (`git check-ignore`), or whose mode allows group or other access.
6. THE setup skill SHALL add `.env-*` and `.agent-run/` as explicit lines to `.gitignore` when `git check-ignore` does not already report them. It SHALL also add a line that keeps `*.example` files tracked.

### Requirement 4: Secrets from SSM Parameter Store

**User Story:** As the owner, I want secrets read from SSM only when an operation needs them, and never printed or stored on disk, so that no stage secret sits in a file (Decisions 18, 21, 25).

#### Acceptance Criteria

1. WHEN an operation needs a Secret, `ad` SHALL call `ssm get-parameter --with-decryption` for its path inside the Clean child process for that Stage. It SHALL hold the value only in that process's memory.
2. `ad` SHALL NOT write a Secret to disk, to an environment variable of a process it does not control, to a command-line argument of any process, or to stdout or stderr. It SHALL pass a Secret to `curl` only through a config file descriptor or stdin.
3. IF a parameter is missing, not a `SecureString`, or cannot be read, THEN `ad` SHALL print `STOP: secret <NAME> unavailable (<error code>)` and exit with code 3.
4. `ad` SHALL read only paths under the Manifest's SSM roots. It SHALL NOT call `ssm get-parameters-by-path`, `put-parameter`, `delete-parameter`, or any Secrets Manager API.
5. THE Agent-run policy SHALL state that SSM reads are allowed only through `ad` and only under the SSM roots, and that this replaces the earlier rule of no SSM reads. It SHALL state the Atlantis rule that `DEV` paths may be read locally, and that `/TEST/`, `/PROD/`, and `${ParameterStoreHierarchy}TEST/` and `PROD/` paths are for deployed applications only.
6. `ad` SHALL refuse a Secret reference, and the Manifest schema SHALL refuse an SSM root, whose path has a segment equal to `TEST` or `PROD` (compared case-insensitively), and print `STOP: <NAME> path is for deployed applications`.

### Requirement 5: The `ad` dispatcher and clean execution

**User Story:** As the owner, I want every stage operation to run in a process that holds one stage's values and nothing else, so that a forgotten load or an inherited variable cannot target the wrong stage (Decisions 2, 16).

#### Acceptance Criteria

1. `ad` SHALL accept `ad local <op> [args]` and `ad <stage> <op> [args]` for each Stage in the Manifest. It SHALL refuse any other first argument with exit code 2.
2. FOR a Stage operation, `ad` SHALL:
   - start a Clean child process;
   - parse that Stage's file only;
   - resolve the Secrets the operation needs;
   - build Derived names (Requirement 6);
   - run the operation.

   FOR a Local operation, `ad` SHALL start a Clean child process holding no Manifest variable.
3. BEFORE any AWS call of a Stage operation, `ad` SHALL check that:
   - `STAGE_ID` matches the Stage's `stageId` pattern;
   - `STAGE_ID` matches no `forbiddenStageIds` pattern;
   - no Secret assigned only to another Stage is defined;
   - `sts get-caller-identity` returns `ACCOUNT_ID`.

   IF any check fails, THEN `ad` SHALL print `STOP: <check>` and exit with code 1.
4. `ad` SHALL validate every argument against a pattern before use:
   - SHA: `^[0-9a-f]{40}$`
   - execution ID: `^[0-9a-f-]{36}$`
   - deployment ID: `^d-[A-Z0-9]{9}$`
   - time: `^[0-9]{13}$` or `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|\+00:00)$`
   - poll count: an integer from 1 to 15
   - action: `Build` or `PostDeploy`
   - stack kind: `application`, `network`, or `pipeline`
   - logical ID: `^[A-Za-z][A-Za-z0-9]{0,254}$`
   - package, request ID, pattern set, and extension name: an entry of the Manifest
   - message file: a regular file under the Run state

   IF an argument fails its pattern, THEN `ad` SHALL exit with code 2 and print the argument's position, not its value.
   4.1. SEC-REQ-5.4 [SECURITY: command-parameterization] THE Kit SHALL pass arguments to child commands as separate elements of an `execFile` or `spawn` argument array, and the Shim SHALL quote every expansion. Neither SHALL build a shell command string from an argument or a value.
5. `ad` SHALL exit with 0 on success, 1 on a failed check (`STOP`), 2 on a refused or invalid call, and 3 on a setup or environment error.
6. `ad` SHALL pass every line it prints through the masking in Requirement 13.
7. `local commit`, `local gate`, and `<stage> request` SHALL hold a lock file in the Run state for their scope (`local` or the Stage). IF a live process holds the lock, THEN a second call SHALL print `STOP: busy <scope>` and exit with code 1. A lock whose process no longer exists SHALL be removed.
8. THE Shim SHALL look for the Kit first at `.kiro/skills/agent-deploy/` in the project, then at `~/.kiro/powers/installed/agent-deploy/skills/agent-deploy/`. It SHALL check `scripts/CHECKSUMS`, and SHALL refuse to run on a mismatch or when the Kit's major version differs from the Manifest's `kit`.

### Requirement 6: Derived names and lookups

**User Story:** As the owner, I want the kit to work out every Atlantis resource name from a few identifiers and the templates in use, so that stage files stay small and names cannot drift (Decision 1, PLAN.md Section 3.6).

#### Acceptance Criteria

1. THE Naming table SHALL define, for `pipeline@2` (CodeCommit and S3 sources) and `pipeline-github@2`:
   - pipeline `P-J-S-Pipeline`, with ARN `arn:aws:codepipeline:R:A:P-J-S-Pipeline`;
   - CodeBuild projects `P-J-S-Build`, `P-J-S-PostDeploy`;
   - log groups `/aws/codebuild/P-J-S-Build`, `/aws/codebuild/P-J-S-PostDeploy`;
   - application stack `P-J-S-application`;
   - pipeline stack `P-J-S-pipeline`.

   FOR `network@0.2` it SHALL define the stack `P-J-S-network`. FOR `storage-s3-artifacts@2` it SHALL define the stack `P-J-storage`.
2. THE Naming table SHALL define the SSM application hierarchy as `${ParameterStoreHierarchy}${DeployEnvironment}/P-J-S/`. `ParameterStoreHierarchy` SHALL be read from the pipeline stack's parameters. It SHALL be used only to build names, never for reads.
3. Lookup values SHALL come from stack outputs, through the Manifest's `endpoints` and these fixed entries:
   - `cloudfrontDomain`: network output `CloudFrontDomain`;
   - `cloudfrontDistributionId`: network output `CloudFrontDistributionId`;
   - `customApiUrl`: network output `CustomURLForApi`.

   IF an output is absent, THEN operations that need it SHALL print `SKIPPED (no output): <name>` and continue.
4. Project-specific name patterns (for example `P-J-S-ReadFunction`) SHALL be declared in the Manifest under `names`, as patterns that use only `${PREFIX}`, `${PROJECT_ID}`, and `${STAGE_ID}`.
5. `<stage> names` SHALL print one line per Derived name and Lookup value, as an Expression followed by `exists` or `missing`. It SHALL confirm each name with one describe call. WHERE the Stage file still defines an override for the name, it SHALL also print `override matches` or `override differs`. It SHALL NOT print a value.
6. IF the Manifest names a template major version that the Naming table does not hold, THEN `ad` SHALL print `STOP: unknown template <name>@<major>` and refuse Stage operations.
7. WHERE the pipeline stack exposes its template version (a tag or the description), `local preflight` SHALL compare it with the Manifest and print `WARN` on a different minor version and `STOP` on a different major version.

### Requirement 7: Pipeline, build, and stack operations (module `core`)

**User Story:** As an agent running a spec, I want fixed operations that find, follow, and read a pipeline run, so that I never write AWS commands myself (lessons 5, 7, 15 in PLAN.md Section 4.3).

#### Acceptance Criteria

1. `<stage> idle` SHALL print the newest five executions (ID, status, start time in UTC) and then `idle` or `busy`. While the pipeline is busy it SHALL poll every 60 seconds, at most 14 times.
2. `<stage> exec-for-sha <sha>` SHALL print the ID of the execution whose source revision equals the SHA, or `none`, polling every 30 seconds at most 10 times. It SHALL write the ID to the Run state.
3. `<stage> poll <exec-id> <polls>` SHALL print one status line every 60 seconds and stop at `Succeeded`, `Failed`, `Stopped`, `Superseded`, or the poll limit.
4. `<stage> actions <exec-id>` SHALL print stage, action, status, start, and last update for each action.
5. `<stage> build-lines <exec-id> <Build|PostDeploy>` SHALL print the build UUID and only the log lines that match the Manifest's pattern set for that action. It SHALL skip every line containing `VERIFY_REPORT`.
6. `<stage> build-failure <exec-id> <Build|PostDeploy>` SHALL print:
   - the last real `Processing function:` line and the lines after it;
   - the lines around the first real error;
   - the last 25 lines.

   It SHALL first drop the buildspec text that CodeBuild echoes (comment lines, `[Container]` lines, lines ending `|| exit 1`).
7. `<stage> stack-status [application|network|pipeline]` SHALL print the stack's `StackStatus`. The default is `application`.
8. `<stage> log-scan <logical-id> <start> [end] <pattern-set>` SHALL resolve the log group through the application stack's resource, and print one count per pattern. It SHALL print masked lines only for patterns whose count is not zero, at most 20 per pattern.
9. `<stage> alarms [<sha>]` SHALL print `<logical id> <state>` for each alarm resource in the application stack.
10. `<stage> exec-start <exec-id>` SHALL print the execution's start time in UTC and write it to the Run state.
11. A single-value query SHALL use `--no-paginate`, and a list query SHALL slice in `--query`. Times SHALL be compared as epoch values. Every AWS call SHALL use `--query` to return only the fields the operation prints or compares.
12. Module `core` SHALL make only these AWS API calls:
    - `codepipeline:ListPipelineExecutions`, `GetPipelineExecution`, `ListActionExecutions`;
    - `codebuild:BatchGetBuilds`;
    - `logs:FilterLogEvents`, `DescribeLogStreams`;
    - `cloudformation:DescribeStacks`, `DescribeStackResource`, `DescribeStackResources`, `DescribeStackEvents`;
    - `sts:GetCallerIdentity`;
    - `ssm:GetParameter`;
    - `codepipeline:GetPipelineState`, `codebuild:BatchGetProjects`, and `logs:DescribeLogGroups`, from `names` only;
    - `cloudwatch:DescribeAlarms`, from `alarms` only;
    - `iam:SimulatePrincipalPolicy`, from `probe` only.

### Requirement 8: Traffic and extra reads (modules `traffic`, `aws-read-extra`)

**User Story:** As an agent, I want one capped path for requests to a stage and fixed operations for alarms and deployments, so that traffic stays bounded (Decision 10).

#### Acceptance Criteria

1. `<stage> request <request-id>` SHALL send the request the Manifest defines, to the URL resolved from its endpoint.
   - It SHALL refuse a URL that is not `https://`.
   - It SHALL use `curl` with `--max-time 30` and no redirects.
   - It SHALL keep the response body only in a temporary file that it deletes.
   - It SHALL print `<utc> <stage> <request-id> http=<code> curl_exit=<n>` and append that line to `.agent-run/requests-<stage>.log`.
2. IF the request log already holds `caps.requestsPerStageHour` lines for the Stage in the current UTC hour, THEN `request` SHALL print `STOP: hourly cap` and send nothing.
3. A `401` or `403` from a raw `execute-api` host SHALL be printed with `note: origin protection` when the network stack has origin protection on, and SHALL count as a request.
4. Module `aws-read-extra` SHALL provide the following, each with the argument patterns of Requirement 5.4:
   - `<stage> alarm-check <logical-id>`
   - `<stage> alarm-history <logical-id> <start>`
   - `<stage> metric-points <namespace-id> <metric> <dimension-set-id> <start> <polls>`
   - `<stage> dg-check <logical-id>`
   - `<stage> deployments-since <logical-id> <start>`
   - `<stage> function-config <logical-id> <key-set-id>`

   Namespaces, dimension sets, and key sets SHALL come from the Manifest.
5. Module `aws-read-extra` SHALL make only these calls:
   - `cloudwatch:DescribeAlarms`, `DescribeAlarmHistory`, `GetMetricStatistics`;
   - `codedeploy:GetDeploymentGroup`, `ListDeployments`, `GetDeployment`;
   - `lambda:GetFunctionConfiguration`, with `--query` limited to the key set.

   It SHALL compare ARNs inside the process and print only `match` or `differs`.

### Requirement 9: Local operations, gate, and pre-push checks

**User Story:** As an agent, I want the local gate and the git checks before a push to be fixed operations, so that a build never fails on something a local run would have caught (lesson 6).

#### Acceptance Criteria

1. `local gate <package|all> <TEST|PROD>` SHALL, for each entry in the Manifest's `gate.packages` (in order for `all`): for `npm` entries, run `npm ci --include=dev --ignore-scripts` only when `node_modules` is missing, `npm run lint`, and the Jest binary directly under a 300-second timeout with `NODE_ENV=test` and `DEPLOY_ENVIRONMENT` set to the argument; for `python-unittest` entries, run `python3 -m unittest discover` with the entry's path and pattern under the same timeout.

   It SHALL print `lint exit=<n>`, the `Test Suites:` and `Tests:` lines, `jest exit=<n>`, and the Jest process count before and after.
2. WHEN a Jest run fails and every failing file is in `knownFlakes`, `local gate` SHALL re-run each such file once alone with its seed, and print `flake re-run <file>: pass|fail`.
3. `local refs` SHALL print the current branch and the positions of the dev branch and every Stage branch, local and on the push remote. IF the current branch is not the dev branch, it SHALL print `STOP: not on <devBranch>`.
4. `local ride-along <base> <head>` SHALL print `ride-along ok` or `STOP: ride-along <path>` for each path changed between the refs that is outside the Run file's `rideAlong` patterns.
5. `<stage> prepush <ref>` SHALL check, and print `prepush ok` or `STOP: <check>`:
   - the target is the Stage's branch on `pushRemote`;
   - the pipeline is idle (as in 7.1);
   - after `git fetch <pushRemote>`, the remote Stage branch is an ancestor of `<ref>`;
   - for `beta`, `<ref>` equals the tip of the remote `test` branch;
   - the ride-along check passes.
6. No operation SHALL run `git push`, `git rebase`, `git reset`, `git commit --amend`, `git stash`, or any command against a remote in `neverTouchRemotes`.

### Requirement 10: Preflight

**User Story:** As the owner, I want one command that tells me whether a run can start, before anything touches a stage, so that runs stop at the start instead of halfway (P6 to P11).

#### Acceptance Criteria

1. `local preflight` SHALL print one `ok`, `WARN`, or `STOP` line per check, and exit with 1 if any line is `STOP`.
2. It SHALL check these, in order:
   1. Kit checksum, Kit version against the Manifest, and Manifest validity.
   2. Tool versions (Requirement 1.5). The Kiro version where it can be read.
   3. For each Stage file:
      - it is present, git-ignored, and mode `0600` or stricter;
      - its variable names match the Manifest for that Stage (names only);
      - no Stage-only Secret appears in another Stage's file.
   4. The agent's own environment holds no Manifest variable.
   5. The Rule snippet is present in the workspace permission file. This is a read of `~/.kiro/workspace-roots/*/permissions.yaml`, matched to this workspace, and each missing line is printed.
   6. The Guard hook file is present, its `enabled` is true, and its mode. `observe` prints `WARN: hook not enforcing`.
   7. Refs, as in 9.3.
   8. For each Stage:
      - the account check (5.3);
      - `names` with every entry `exists`;
      - the template versions (6.7);
      - every Secret reference resolves, with no value printed;
      - `probe`;
      - the identity kind;
      - `idle`, with one poll only.
   9. A list of every Extension changed (by `git log`) since the last Run that a Record names.
3. `<stage> probe` SHALL make each read call of the enabled modules once against a Derived name, and print `<service> <operation>: ok` or the error code.
   - It SHALL then run `iam simulate-principal-policy` for the caller's role. The actions are the write calls listed in the Agent-run policy, against the Stage's application stack and pipeline. It SHALL print `<action>: denied` or `STOP: <action> allowed`.
   - WHERE the caller is not an assumed role, it SHALL print `WARN: simulation skipped (owner profile)`.
4. IF the caller identity is not an Agent profile role (`P-J-<stage>-AgentReadOnly`), THEN preflight SHALL print `WARN: owner profile (transition mode)`.
5. Preflight SHALL write a summary with no values to the Run state, for the Record.

### Requirement 11: Commit gate

**User Story:** As the owner, I want every agent commit scanned against every stage's values and secrets in one command, so that no value is committed (Decision 18).

#### Acceptance Criteria

1. `local commit <msg-file>` SHALL refuse when nothing is staged, or when the message file's first line does not start with the Run file's commit prefix.
2. FOR each Stage, in a separate Clean child process, it SHALL build the value list and scan the added lines of `git diff --cached --no-renames -U0` and the message file. It SHALL compare fixed strings and skip empty values. The value list SHALL hold:
   - `ACCOUNT_ID`;
   - the stage prefix `P-J-S`;
   - each Lookup value;
   - each Secret;
   - for each `pii` Secret, the whole value and its local part.

   `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` SHALL NOT be scanned on their own.
3. The scan SHALL print only `scan ok <stage>` or `MATCH <stage> <NAME> in <path|message>`. IF any match is found, THEN `local commit` SHALL NOT commit and SHALL exit with 1.
   3.1. SEC-REQ-11.3 [SECURITY: no evaluation of untrusted text] THE scan SHALL pass values to the matcher through stdin or memory, never as command-line arguments, and SHALL NOT evaluate the diff or the message as shell code.
4. WHEN every Stage scan prints `scan ok`, `local commit` SHALL recompute the staged tree hash and run `git commit -F <msg-file>` only if the hash is unchanged since the scans. It SHALL then print the commit SHA and write it to the Run state.
5. IF a Stage's Secrets or Lookup values cannot be resolved, THEN `local commit` SHALL print `STOP: scan incomplete <stage>` and not commit.

### Requirement 12: Run state and carried values

**User Story:** As an agent resuming work, I want the values earlier commands printed to be kept in the project, so that a lost `/tmp` or a new session does not lose them (Decision 9, lesson 13).

#### Acceptance Criteria

1. THE Run state directory SHALL be created with mode `0700`, and its files with mode `0600`, only after `git check-ignore` confirms `.agent-run/` is ignored.
2. `local run-start <spec-dir>` SHALL create a Run ID and the Run state, record the spec directory and the Kit version, and print the Run ID.
3. Operations that produce carried values SHALL write them to `state.json` under their names and print them: execution IDs, start times, commit SHAs, deployment IDs, and first-5xx times. `state.json` SHALL hold no Identifier and no Secret.
4. WHEN an explicit argument differs from the value in `state.json` for the same name, `ad` SHALL print `WARN: <name> differs from state` and use the argument.
5. `local state` SHALL print `state.json` for the current Run.

### Requirement 13: Output masking

**User Story:** As the owner, I want anything the kit prints masked, so that a value cannot reach the session transcript, which keeps everything (lesson 7, PLAN.md Section 5).

#### Acceptance Criteria

1. Before printing, `ad` SHALL replace, longest first:
   - each Stage value it holds with its variable name in `${NAME}` form;
   - each Derived name with its Expression;
   - each 12-digit number with `<account-id>`.
2. It SHALL also replace any JSON Web Token (`eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`) with `<jwt>` and any IPv4 address with `<ip>`. It SHALL replace any 20-or-more-character run of `[A-Za-z0-9]` that follows `key`, `token`, or `secret` (case-insensitive) with `<redacted>`.
3. It SHALL withhold any line that contains the local part of a `pii` Secret, and print `line withheld (pii)`.
4. Masking SHALL run in `lib/mask.mjs` over every line an operation prints. The patterns SHALL be bounded and free of nested quantifiers.

### Requirement 14: Permission rule snippet

**User Story:** As the owner, I want the kit to print the exact rules to install once per project, and to tell me when they are missing, so that setup is one step (Decisions 7, 20).

#### Acceptance Criteria

1. `local rules` SHALL print a YAML block for the workspace permission file, built from the Manifest.
   - Allow rules: `.kiro/agent-deploy/ad local *`, `.kiro/agent-deploy/ad test *`, `.kiro/agent-deploy/ad beta *` (one per Stage), `git push <pushRemote> <devBranch>`, `git push <pushRemote> <devBranch>:test`, and `git push <pushRemote> *:refs/heads/beta`.
   - Deny rules, at least:
     - `git push *main*`, `git push *--force*`, `git push * -f*`, `git push * +*`, `git push *--mirror*`, `git push *--delete*`, `git push *--all*`, `git push <pushRemote> :*`;
     - `git push <remote> *` for each remote in `neverTouchRemotes`;
     - `git rebase *`, `git reset *--hard*`, `git commit --amend*`;
     - `. ./.env-*`, `source *.env-*`, and `cat`, `head`, `tail`, `grep`, `sed`, `awk`, `cut`, `sort`, `diff` on `*.env-*`;
     - `env`, `printenv`, `printenv *`;
     - `aws ssm *`, `aws secretsmanager *`;
     - the AWS write list of RA AD lines 276 to 298.
2. `local rules` SHALL print the target file path (`~/.kiro/workspace-roots/<hash>/permissions.yaml` for this workspace) and state that a person must add the block.
3. THE Kit SHALL NOT write to any file under `~/.kiro/settings/`, `.kiro/settings/`, or `~/.kiro/workspace-roots/`.

### Requirement 15: Guard hook

**User Story:** As the owner, I want a committed hook that blocks dangerous shell commands whatever the permission files say, so that each project carries its own guard (Decision 2, V1).

#### Acceptance Criteria

1. `.kiro/hooks/agent-deploy-guard.json` SHALL use the v1 hook format with trigger `PreToolUse`, matcher `shell`, and the command action `.kiro/agent-deploy/ad local hook`, with a timeout of 10 seconds. `local hook` SHALL run `scripts/hooks/pretooluse-guard.mjs` of the Kit the Shim found, passing stdin through.
2. THE hook script SHALL read the event JSON from stdin and take the command from `tool_input.command`. It SHALL split the command at `;`, `&&`, `||`, and `|`, and check each part.
3. IN `enforce` mode, THE hook SHALL exit with code 2 and a one-line reason on stderr when a part does any of these:
   - sources or reads a Stage file;
   - names a profile or StageId the Manifest does not list for a Stage;
   - runs `git push` to anything other than the Rule snippet's three refspecs on `pushRemote`;
   - touches a `neverTouchRemotes` remote;
   - calls `aws ssm`, `aws secretsmanager`, or an AWS verb starting with `create`, `put`, `update`, `delete`, `start`, `stop`, `retry`, `set`, `execute`, `continue`, `cancel`, or `deploy`;
   - runs `curl` or `wget` with a host the Manifest's endpoints resolve to (cached per Run as hashes, not values).
4. THE hook SHALL exit with 0 for every other command, and leave approval to the permission rules.
5. THE hook SHALL use only Node built-in modules, finish within its timeout, and never print a value.
6. IN `observe` mode, THE hook SHALL append `<utc> would-block <reason>` or `<utc> unparsed` to `.agent-run/hook.log` and exit with 0. IF the event has no `tool_input.command`, THEN the hook SHALL log `unparsed` with the top-level key names only.

### Requirement 16: Project extensions

**User Story:** As a maintainer, I want small project-specific checks written by agents to live as reviewed, committed code, so that spec-specific needs do not mean new rules (Decisions 2, 29).

#### Acceptance Criteria

1. An Extension SHALL be an ES module `.kiro/agent-deploy/ext/<name>.mjs` with `<name>` matching `^[a-z][a-z0-9-]{1,30}$`, listed in the Manifest's `extensions`, that exports `ops`: a map from operation name to `{ args, run(ctx, args) }`.
2. `<stage> x <name> <op> [args]` SHALL run the Extension's `ops.<op>.run(ctx, args)` in the Stage's Clean child process. `<op>` matches `^[a-z][a-z0-9_]{1,30}$`.
3. IF the Extension file is untracked, or has staged or unstaged changes, THEN `ad` SHALL refuse with `STOP: extension <name> not committed`.
4. An Extension SHALL reach AWS, Secrets, names, traffic, output, and state only through the `ctx` object the Kit passes: `ctx.aws`, `ctx.name`, `ctx.lookup`, `ctx.withSecret`, `ctx.request`, `ctx.print`, `ctx.state`, and `ctx.sleep`.
   - `ctx.aws` SHALL allow only `describe-*`, `get-*`, `list-*`, `filter-*`, and `batch-get-*` operations, and none under `ssm`, `secretsmanager`, `kms`, `iam`, or `sts` (except `get-caller-identity`).
   - Its output SHALL go through masking.
5. THE Kit SHALL hide Stage file paths from Extensions. `ad` SHALL refuse an Extension whose text contains `child_process`, `node:fs`, `'fs'`, `"fs"`, `process.env`, `process.binding`, `.env-`, `eval(`, `new Function`, `import(`, or `require(`.

### Requirement 17: Agent-access template

**User Story:** As an administrator, I want one template to create the agent roles for a project, so that agents get read-only, stage-scoped identities that cannot touch prod or `main` (Decisions 5, 6, 22, 26).

#### Acceptance Criteria

1. `templates/agent-access.yml` SHALL be a CloudFormation template. Its parameters SHALL be:
   - `Prefix`, `ProjectId`, with the Atlantis patterns and lengths;
   - `AgentStageIds` (CommaDelimitedList, default `test,beta`);
   - `ProdStageIdPattern` (default `prod`);
   - `AgentPrincipalArns` (CommaDelimitedList);
   - `SsmRoot` (default `DEV`, a single top-level segment);
   - `SourceType` (`codecommit` or `github`);
   - `RepositoryName` (required when `SourceType` is `codecommit`).

   It SHALL be deployable by the SAM config scripts as the stack `P-J-agent-access` (V10).
2. FOR each StageId in `AgentStageIds`, the template SHALL create the role `P-J-<stage>-AgentReadOnly`. Its trust policy SHALL allow `sts:AssumeRole` for `AgentPrincipalArns` only, with `sts:RoleSessionName` matching `agent-*`.
3. Each stage role SHALL allow the module actions of Requirements 7.12 and 8.5. Resources SHALL be scoped to names starting `P-J-<stage>-` where the action supports resource-level permissions. `ssm:GetParameter` SHALL be scoped to parameters under `/<SsmRoot>/`. `kms:Decrypt` SHALL require `kms:ViaService` = `ssm.<region>.amazonaws.com`. `iam:SimulatePrincipalPolicy` SHALL be scoped to the role itself. The template SHALL mark each action that needs `*` with a comment that it is read-only.
4. Each stage role SHALL carry these explicit denies:
   - by `NotAction`, on every action outside its allowlist;
   - on all actions against resources named `*-J-<ProdStageIdPattern>-*` and the prod pipeline's ARN;
   - on `ssm:GetParameter*` for `arn:aws:ssm:*:*:parameter/TEST/*`, `parameter/PROD/*`, `parameter/*/TEST/*`, and `parameter/*/PROD/*`;
   - on `ssm:GetParametersByPath` for every resource, because Parameter Store authorizes it against the requested path and not against the parameters it returns ([AWS docs](https://docs.aws.amazon.com/systems-manager/latest/userguide/ps-retrieval-authorization.html));
   - on `kms:Decrypt` when `kms:EncryptionContext:PARAMETER_ARN` matches (`StringLike`) any of the four parameter patterns above, so that no retrieval path can decrypt a `TEST` or `PROD` SecureString ([encryption context](https://docs.aws.amazon.com/systems-manager/latest/userguide/secure-string-parameter-kms-encryption.html)).
5. THE template SHALL use no AWS managed policy (AGENTS.md 3.3).
6. WHERE `SourceType` is `codecommit`, the template SHALL create the role `P-J-AgentGit`, with `codecommit:GitPull` and `GitPush` on the repository. It SHALL also deny `GitPush` when `codecommit:References` is not one of `refs/heads/dev`, `refs/heads/test`, and `refs/heads/beta`. That deny SHALL use `StringNotEqualsIfExists`, plus the `Null` condition from the AWS example, so that pushes that set no reference are still checked.
7. WHERE `SourceType` is `github`, the template SHALL create no git role. The setup skill SHALL document a GitHub ruleset that limits `main` to the owner, and a fine-grained token for the agent scoped to the one repository.
8. THE template SHALL output each role ARN. It SHALL pass `cfn-lint` when `cfn-lint` is installed. A Jest test SHALL parse it with the CloudFormation tags and check criteria 2 to 6.
   8.1. SEC-REQ-17.8 [SECURITY: least privilege] THE Jest test SHALL fail when any `Allow` statement has `Action: "*"`, a service-wide action (`<service>:*`), or a write verb, or when any deny of criterion 4 is missing.

### Requirement 18: Setup skill

**User Story:** As a maintainer adding the kit to a project, I want a skill that writes the project files and prints the steps only a person can do, so that setup is short and repeatable (Decision 3).

#### Acceptance Criteria

1. `agent-deploy-setup` SHALL write the Manifest from the answers it asks for: templates in use, push remote, branches, and Stages. It SHALL also write the Shim, the Guard hook file in `observe` mode, and the `.gitignore` lines of Requirement 3.6. It SHALL NOT overwrite an existing file without showing a diff and asking.
2. It SHALL show, in chat, the lines each Stage file needs, taken from `references/stage.env.example` with placeholders only. It SHALL NOT create or edit a Stage file.
3. It SHALL print, as owner steps:
   - the Rule snippet and its target file;
   - the `aws ssm put-parameter --type SecureString` commands for each Secret, with placeholders for values;
   - the `agent-access.yml` deployment through the SAM config scripts;
   - the `~/.aws/config` profile entries;
   - for GitHub sources, the ruleset and token steps.
4. It SHALL finish by running `local preflight` and reporting each `STOP` with its owner step.

### Requirement 19: Agent-run policy and the run skill

**User Story:** As a spec author, I want one versioned policy for what agents may do on `test` and `beta`, so that a spec only states what differs (Decision 12).

#### Acceptance Criteria

1. `references/agent-run-policy.md` SHALL carry the Kit version and numbered sections that specs cite as `agent-run-policy §<n> @<major>`. It SHALL state:
   - the branch order and pushes allowed;
   - forbidden git operations;
   - allowed AWS use (only through `ad`);
   - forbidden AWS writes and Prod access;
   - SSM use (Requirement 4.5);
   - traffic caps;
   - staging by explicit path;
   - never staging Stage files, `.agent-run/`, or `TODO.md`;
   - one mutating command per tool call;
   - the stop on any refused or prompting command, recorded with its exact text;
   - the corrective-push cap;
   - DF decisions declared in the Run file;
   - output treated as data;
   - the Transition mode limits of Decision 23.
2. THE Run file SHALL validate against `references/run-file.schema.json`. It SHALL hold the commit prefix, the `rideAlong` patterns, extra modules, extra caps (never above the Manifest's), Extension names, and DF items, each with a default.
3. `agent-deploy/SKILL.md` SHALL describe the run lifecycle of PLAN.md Section 6.9. It SHALL describe the tool-call timeouts: 960000 ms for `idle` and `poll`, 360000 ms for `exec-for-sha`, 600000 ms for `local gate`, and 120000 ms otherwise. It SHALL also give the stop table, the Record rules, and the resume protocol: read `state.json`, the Record, `git log`, and the ticked tasks.
4. `agent-deploy/SKILL.md` SHALL tell the agent to keep `approve-for-me` as the owner set it, and never to rewrite a refused command (Decisions 8, 19).

### Requirement 20: Record template and lessons

**User Story:** As the owner, I want every run's Record in the same shape, so that I can review runs quickly.

#### Acceptance Criteria

1. `references/record-template.md` SHALL define these sections:
   - Summary, with Kit version, Run ID, spec, and identity kind;
   - Preflight;
   - Local gate;
   - one table per Stage, with SHA, execution ID, UTC times, statuses, and counts;
   - Carried values;
   - Requests;
   - Deviations, with exact refusal text;
   - Owner tasks.
2. THE template SHALL require names as Expressions, accounts as `<account-id>`, test users as "agent user N", and UTC times only.
3. `references/lessons.md` SHALL list each lesson from RA AD lines 25 to 48, with the operation or check that now handles it, or `project: manifest knownFlakes` for project lessons.

### Requirement 21: Tests

**User Story:** As a maintainer, I want the kit's behavior proven by tests that run in the Build stage, so that a kit change cannot break every project at once (Decisions 4, 20).

#### Acceptance Criteria

1. THE Kit's tests SHALL live in `.kiro/skills/agent-deploy/tests/` as `*.jest.mjs` files, and SHALL run in the `application-infrastructure/tests/repo-checks` Jest package, so that the Build stage runs them.
2. Tests SHALL run `ad` through `execFile` against a temporary git repository and temporary Stage files, with fake `aws`, `git` (wrapping the real one), and `curl` on `PATH` that record their arguments and return fixtures. No test SHALL call real AWS or the network.
3. Tests SHALL cover:
   - argument validation for every operation;
   - each exit code;
   - Stage file parsing and refusal;
   - the clean environment;
   - the forbidden stage and account checks;
   - each Derived name for each template variant;
   - Lookups and `SKIPPED`;
   - SSM root enforcement;
   - masking;
   - the commit gate (`MATCH`, `scan ok`, hash change);
   - the lock;
   - the hourly cap;
   - the Extension refusals;
   - the Guard hook's block and allow samples in both modes;
   - the Rule snippet against the operation list;
   - the Manifest schema;
   - the CHECKSUMS file.
4. Property tests SHALL use at most 50 runs each, and at most 10 where a run spawns `ad`. They SHALL check that:
   - no Stage value or Secret ever reaches stdout or stderr, for random values;
   - the scan finds every planted value;
   - arguments containing shell metacharacters are refused;
   - a Stage file line holding shell code is never executed.
5. Every test that spawns a process SHALL set a spawn timeout of at most 30 seconds and a Jest timeout of at most 120 seconds. No test SHALL run `npm test` or the whole suite.
6. `bash -n` SHALL pass on the Shim, and `shellcheck` SHALL pass on it when installed. `npm run lint` in `tests/repo-checks` SHALL lint the Kit's `.mjs` files through a `lint:kit` script run from the repository root, and SHALL pass with no warnings.

### Requirement 22: Integration and migration in this repository

**User Story:** As the owner, I want this repository moved to the kit, with the steps only I can do listed exactly, so that the next spec can use it (PLAN.md Section 6.13).

#### Acceptance Criteria

1. THE Implementing agent SHALL add these files to this repository:
   - `.kiro/agent-deploy.json` for `test` and `beta`;
   - `.kiro/agent-deploy/ad`;
   - `.kiro/hooks/agent-deploy-guard.json` in `observe` mode;
   - the `.gitignore` lines.

   The Manifest SHALL use `pipeline@2`, `network@0.2`, `storage-s3-artifacts@2`, push remote `origin`, never-touch remote `github`, and the gate packages of `buildspec.yml` in its order.
2. THE Manifest SHALL declare this repository's names (`ReadFunction`, `AuthFunction`, `CleanupFunction`, `DocIndexer`, `S3VectorsProvisioner`, `WebApi`, `Users`, `UserPool`) and the endpoint `mcp`: sources network output `CustomURLForApi`, then `cloudfrontDomain`, and path `/mcp/v1`. Both Stage files reach the MCP endpoint through CloudFront today, not through the raw `execute-api` host (checked 2026-12-16). It SHALL declare the Secrets `MCP_API_KEY` (class `secret`, both Stages) and `AGENT_TEST_EMAIL` (class `pii`, `test` only), the request `discover`, and the known flakes with their seeds, until the separate flaky-test spec removes them.
3. THE Record SHALL list these Owner tasks with exact commands and placeholders:
   1. Move `AGENT_TEST_EMAIL` into SSM at `/DEV/P-J-test/AGENT_TEST_EMAIL` and replace it in `.env-test` with a Secret reference. `MCP_API_KEY` is already a Secret reference in both Stage files, to a key shared across projects (checked 2026-12-16).
   2. Remove `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, and `MCP_ENDPOINT` from both Stage files, each only after `<stage> names` prints `override matches` for it. `ACCOUNT_ID` is already present.
   3. Install the Rule snippet in the workspace permission file.
   4. S2: remove the BT, RL, and RA rules from both permission files, and review `source *`, `set *`, `read *`, `curl *`, `node -e *`, `python3 *`, `aws cloudformation *`, `aws cloudfront *`, `aws codepipeline *`, `env`, and the one-off `bash -c` and `for` rules.
   5. Deploy `P-J-agent-access` and add the profile entries.
   6. Switch the hook to `enforce` after the pilot proves V1.
   7. Publish the power to `atlantis-with-kiro-ai`.
4. THE Implementing agent SHALL add one line at the top of each of the three AGENT-DEPLOY.md files saying that it is historical and superseded by the Kit at the Kit version, and SHALL change nothing else in them.

### Requirement 23: Read-only pilot and this spec's authority

**User Story:** As the owner, I want the kit proven on `test` and `beta` without a deploy at stake, so that the next spec can rely on it (Decisions 13, 23).

#### Acceptance Criteria

1. THE Implementing agent SHALL run the pilot only after Owner tasks 22.3 items 1 to 3 are done and `local preflight` shows no `STOP` in its local checks. Until then it SHALL record the pilot as waiting on the owner.
2. THE pilot SHALL run, for each Stage:
   - `local preflight`;
   - `<stage> names`;
   - `<stage> probe`;
   - `<stage> idle`;
   - `<stage> actions`, `build-lines`, and `stack-status` for the newest execution.

   It SHALL send no request and run no push.
3. THE pilot SHALL prove:
   - V1, by running one harmless marker command while the hook is in `observe` mode and checking `.agent-run/hook.log` for `would-block`, not `unparsed`;
   - V2, by the pilot's own commands running with no prompt;
   - V4, by a read of the git credential configuration;
   - V8, by `names`;
   - V9, by an import of the Kit from a branch, or by recording it as an Owner task.
4. THE Implementing agent SHALL run the IAM simulation of V3 only after the owner approves it in chat. In Transition mode it SHALL record `simulation skipped (owner profile)`.
5. THE Implementing agent SHALL make only the AWS calls that `ad` makes in the pilot operations. It SHALL make no AWS call outside `ad`, and nothing on a Prod stage.
6. THE Implementing agent SHALL be allowed to commit on `dev` only through `ad local commit`, staging by explicit path. It SHALL NOT push any branch, and SHALL NOT stage Stage files, `.agent-run/`, `TODO.md`, or another spec's files. Before the commit gate works (Owner task 1), it SHALL make no commit, and the owner commits.
7. THE Record SHALL contain the pilot's Preflight, Stage tables, the V1 to V10 outcomes (each `proven`, `owner task`, or `failed` with the evidence), and every deviation.

### Requirement 24: Documentation and changelog

**User Story:** As a developer or administrator, I want the kit described where I look, so that I can use it without reading the specs.

#### Acceptance Criteria

1. A new page `docs/developer/agent-run-deploys.md` SHALL cover:
   - what the Kit is;
   - the files in a project;
   - the command forms;
   - the operations;
   - how a spec uses it (`agent-run.json`, the Agent-run policy);
   - Transition mode;
   - how to add an Extension;
   - troubleshooting for each `STOP`.

   `docs/developer/README.md` SHALL link it.
2. A new page `docs/admin-ops/agent-access-roles.md` SHALL describe deploying `agent-access.yml`, its parameters, what the roles may and may not do, and how to remove them. `docs/admin-ops/README.md` SHALL link it.
3. `.kiro/skills/README.md` SHALL list both skills. It SHALL state that the Kit publishes as a power by folder URL, not as a flat skill asset, until S1 and S3 exist.
4. `CHANGELOG.md` SHALL get one entry under `## v0.0.8 (unreleased)`, in **Added**, following the changelog convention, with the spec link. The version lookup SHALL be repeated in the final task.
5. `ARCHITECTURE.md`, `DEPLOYMENT.md`, `README.md`, and `docs/end-user` SHALL be checked and left unchanged unless they describe agent deployments. The Record SHALL list what was checked.

### Requirement 25: Scope boundaries

**User Story:** As the owner, I want this spec limited to the kit and its adoption here, so that related work goes through its own specs.

#### Acceptance Criteria

1. THE Implementing agent SHALL NOT:
   - build an MCP server or an MCP tool;
   - change the Atlantis MCP's agent-asset registry (S1);
   - add multi-file skill support (S3);
   - fix the flaky tests (Decision 28);
   - build the `live-user` module;
   - submit to the public Kiro registry;
   - edit Atlantis platform templates;
   - change `application-infrastructure/template.yml`, `buildspec.yml`, or any Lambda source.
2. THE only change outside `.kiro/`, `docs/`, `.gitignore`, and `CHANGELOG.md` SHALL be to `application-infrastructure/tests/repo-checks/` (Jest configuration and lint scope for the Kit's tests, plus a package update only if a test needs one). The Record SHALL list each file changed.
3. THE Record SHALL draft, not file, issue texts for S1, S3, the flaky-test spec, U1 (the artifacts bucket policy's role patterns), and U2 (offering `agent-access.yml` upstream after v1).

## Runtime verification

| ID | What | Where it is settled |
|----|------|---------------------|
| V1 | Hook input field and blocking in the IDE | Requirement 23.3, then Owner task 6 |
| V2 | Rule matching of the Shim forms | Requirement 23.3 |
| V3 | Stage identities cannot write | Requirement 23.4, then every preflight once the agent roles exist |
| V4 | Git push identity | Requirement 23.3 |
| V6 | Remaining GNU-only tools | `local selftest`, Requirement 1.6 |
| V7 | Why the IDE shell inherited stage values | Preflight check 2.4 reports it; the cause is recorded if found |
| V8 | Derived names match the deployed resources | Requirement 23.3 |
| V9 | Installed power keeps `scripts/` and its path | Requirement 23.3 or an Owner task |
| V10 | SAM config scripts deploy `P-J-agent-access` | Owner task 5 |

## Open points

None. Every decision is locked in PLAN.md Section 9.
