# Reusable kit for agent-run deploys and checks on test and beta

> **Status**: Locked on 2026-12-16. All 22 questions are answered and recorded in Section 9.
> **Source of intent**: the owner's request in chat on 2026-12-15 (quoted in Section 1), the owner's answers to Q1 to Q22 on 2026-12-16, and the three AGENT-DEPLOY.md files the request names. This directory has no `SPEC.md`. The plan treats the request and the answers as given intent. It treats the "Carrying this into a skill" proposals in [rollback-alarms AGENT-DEPLOY.md:329-352](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md) as proposals to review, because an agent wrote them.
> **Reviewed against**: `dev` at `c600e8b` on 2026-12-16. `test`, `beta`, and `main` and their `origin` refs are at `699e2b6`.

Short names used below. **BT** = [`0-0-8-check-bucket-access-tag`](../0-0-8-check-bucket-access-tag/). **RL** = [`0-0-8-rate-limit-record-shared-across-tiers`](../0-0-8-rate-limit-record-shared-across-tiers/). **RA** = [`0-0-8-version-scoped-rollback-alarms`](../0-0-8-version-scoped-rollback-alarms/). **AD** = a spec's `AGENT-DEPLOY.md`, **V** = its `VERIFICATION.md`, **D** = `design.md`, **T** = `tasks.md`, **Rq** = `requirements.md`. "Owner" means the maintainer. In name patterns, **P** = Prefix, **J** = ProjectId, **S** = StageId, **R** = Region, **A** = AccountId, **O** = S3OrgPrefix.

## 1. Summary

The request:

> Each of these files record methods used during previous task executions to ensure the agents can run tests, send traffic, and inspect logs against live resources autonomously without needing maintainer intervention. The process requires a preset list of commands, .env-test and .env-beta files file variables, and a list of approved commands for permissions.yml. I want this process to be standardized not only for this project, but other projects as well so it can be a reusable skill, power, or other method. [...] produce a workflow, skill, power, etc that can be exported and used in other projects to free up maintainer time during task execution when it is safe for an agent to send traffic to and inspect test and beta instances without affecting a prod instance.

Six specs in this repository grew the method step by step. Each run rewrote it: a new runbook in `/tmp` written by the agent, 30 to 55 new permission rules added by the owner, and 100 or more lines of authority and secret-handling requirements. The last run (RA) needed no approval prompts. The owner still had to install 54 rules before it, and answer a stop during it.

**Headline finding.** The permission rules stop prompts. They do not keep prod safe. The user file allows `source *`, `set *`, `python3 *`, `node -e *`, `curl *`, `git *`, and `aws cloudformation *` (Section 3.4). Kiro does not read function bodies. In RA, three commands broke the shape rules and ran without a prompt ([RA V:247](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)). Nobody has checked what the stage AWS profiles are allowed to do. The safety boundary has to be the AWS identity and the git host (decisions 5 and 6).

**The kit after the owner's answers.** Working name **`agent-deploy`**, command `ad`.

1. **Atlantis-specific, Kiro-first, Linux-first.** It stays generic where that costs little, for example time handling in Node and a standard Agent Skill core.
2. **Names derived, not stored.** From P, J, S, R, A and the Atlantis templates a project uses, `ad` derives the pipeline, CodeBuild projects, log groups, and the pipeline, application, and network stack names. Values that the templates do not fix, such as the CloudFront domain, API endpoints, and custom domains, are read from stack outputs. Stage files shrink to a few identifiers and secret references.
3. **Secrets from SSM.** Stage files name SSM Parameter Store paths under an allowed root such as `/DEV/`. `ad` reads them inside its own process and never prints them.
4. **A reviewed `ad` executable.** It runs each stage operation in a clean child process. Three Kiro rules cover it (`local`, `test`, `beta`), plus a committed `PreToolUse` guard hook. There is no MCP server. Projects may add small committed extensions written by agents.
5. **Safety outside Kiro.** Dedicated per-stage agent IAM roles and a separate agent git identity that cannot push to `main`. An administrator deploys both from a kit template as one `P-J-agent-access` stack. Until then, a transition period runs on owner profiles. In that period agents may push only after the broad permission allows are removed and the guard hook is proven.
6. **Distribution.** A Kiro power built in this repository under `.kiro/skills/agent-deploy/` and published to [`63Klabs/atlantis-with-kiro-ai`](https://github.com/63Klabs/atlantis-with-kiro-ai). Users install it from its GitHub folder URL. The Atlantis MCP lists that URL once it learns a `powers` asset type, which is a spin-off in this repository. The power is not submitted to the public Kiro registry, because it is specific to Atlantis.

## 2. Assessment of the request

### 2.1 Requirements (given)

| ID | Requirement | Source | Verdict | Evidence |
|----|-------------|--------|---------|----------|
| R1 | Standardize the method: preset commands, stage files, and approved permission rules | Request | Clear and feasible | The three ADs share a core: BT AD:217-225, RL AD:24-43, RA AD:69-106 |
| R2 | Reusable in other projects and exportable as a skill or power | Request, Q3 | Feasible, with limits | Kiro skills can bundle `scripts/`, and powers can bundle skills (kiro.dev/docs/skills, /docs/powers/create). Permission rules cannot ship in a repo or a power ("A cloned repo cannot inject permission rules", kiro.dev/docs/permissions), so a person installs them |
| R3 | Agents run tests, send traffic, and read logs on live test and beta without the maintainer | Request | Feasible | RA ran with no prompt and no refusal ([RA V:45, 254](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)) |
| R4 | Never affect prod | Request | Feasible with decisions 5, 6, and 22 | Today prod is protected only by instructions and deny patterns. All stages are in one account ([BT V:16](../0-0-8-check-bucket-access-tag/VERIFICATION.md)) |
| R5 | Draw on industry standards | Request | Clear | Section 4.2 |
| R6 | Free up maintainer time | Request | Clear | Target: one setup per machine and project, then no stop during a run except decisions declared before it |
| R7 | Atlantis-specific. Kiro-first and Linux-first. Generic and cross-platform where that costs little | Q1 | Clear | Section 4.3 |
| R8 | Keep it tight. Derive all resource names and ARNs (pipeline, network, storage, and application stacks) from the Atlantis naming convention and the templates in use | Q1 | Feasible. A few values need a stack-output lookup | Section 3.6 |
| R9 | Pipelines with a GitHub source (deployed through CodePipeline) are in scope | Q1, Q19 | Clear | `template-pipeline-github` v2.0.7 through CodeConnections (decision 26). A push to the stage branch on GitHub starts the pipeline |
| R10 | Distribute through the Atlantis MCP as an asset. Users install it from a link | Q1, Q3, Q20 | Feasible with spin-off S1 | The MCP has no `powers` asset type, and its `hooks` type is enabled with no content (Section 3.7). Kiro documents no one-click link for a power from a repository URL (Section 3.3), so the link is the GitHub folder URL with import steps (decision 27) |
| R11 | No new MCP server. If a tool is needed later, add it to the Atlantis MCP after evaluation | Q2, Q14 S1 | Clear | |
| R12 | Agent-written code is allowed in small amounts inside each project | Q2, Q22 | Clear | Committed extensions with read-only helpers (decision 29) |
| R13 | Secrets come from SSM Parameter Store. A stage file gives a path such as `/DEV/*`, and the scripts read the secret from it | Q11, Q18 | Feasible. Replaces the earlier rule of no SSM reads (BT Rq19.4, RL Rq12.7, RA Rq7.4) | The earlier rule blocked reads of application secrets. This one reads developer-held secrets under an allowed root, inside `ad`. Decisions 21 and 25 limit it |

### 2.2 Proposals from RA AD "Carrying this into a skill" (reviewed, not given)

| ID | Proposal | Disposition |
|----|----------|-------------|
| P1 | Keep the shape contract, the `unset` line, and the command templates | Superseded by decision 2. `ad` loads stage files in its own clean process |
| P2 | Move spec-specific values into a config file | Accepted: manifest plus a per-spec run file (Section 6.4) |
| P3 | Rename `rl_` and `/tmp/rl0-0-8.*` | Accepted: `ad`, with no version in any path |
| P4 | Bundle rules by capability | Accepted as modules (decision 10) |
| P5 | One dispatcher rule or one rule per function | Decided: three rules (decision 7) |
| P6 to P9 | Preflight, self-test, probe, names check | Accepted (Section 6.8) |
| P10 | Resume protocol | Accepted, with state files (decision 9) |
| P11 | Starting-state check | Accepted |
| P12 | `approve-for-me`, runbook location, one source for the variable list | Decided: keep it on (decision 8). Location: decision 4. One source: the manifest |

### 2.3 Needs runtime verification

| ID | What | How and when |
|----|------|--------------|
| V1 | A `PreToolUse` hook in `.kiro/hooks/` receives the shell command in the Kiro IDE (probably `tool_input.command`), and exit code 2 blocks it | Hook files run in the IDE and matcher `shell` is documented, but the docs do not show the field ([kiro.dev/docs/hooks/types](https://kiro.dev/docs/hooks/types.md#pre-tool-use)). Log one real event to a file and block one harmless marker command. Pilot step 1 |
| V2 | A rule such as `"<shim> test *"` matches `<shim> test poll <id> 14` | One harmless call per form. Pilot |
| V3 | What each stage identity may do: the reads succeed, and the writes in Section 6.7 are denied | `iam simulate-principal-policy`. The owner approves the call. Pilot, then on every preflight |
| V4 | Which identity `git push origin` uses | `git config --get-regexp credential`. Read only. Pilot |
| V6 | Linux is the target. Show which GNU-only tools remain | `selftest` on Linux. macOS is best effort (decision 1) |
| V7 | Why the IDE shell inherited `.env-beta` values ([BT PLAN:118](../0-0-8-check-bucket-access-tag/PLAN.md)) | `ad` cleans the environment either way. Find the cause for other projects |
| V8 | The derived names match the deployed resources for this repository on `test` and `beta` | `ad <stage> names` confirms each one with a describe call. Pilot |
| V9 | A Kiro power imported by GitHub folder URL keeps `skills/<name>/scripts/` and installs to `~/.kiro/powers/installed/<name>/` | Import from a branch of `atlantis-with-kiro-ai`. The permissions page names this path, and the import page does not describe it (kiro.dev/docs/permissions, /docs/powers/installation) |
| V10 | The organization's SAM config scripts can deploy `agent-access.yml` as a stack without a StageId (`P-J-agent-access`), the way they deploy `P-J-storage` | Read the scripts' supported infrastructure types before the template is written. If they cannot, the admin deploys it with the scripts' generic template path or as a service-role stack. Migration step 4 |

V5 (MCP tool timeouts) is dropped, because decision 2 rules out an MCP server.

### 2.4 Trade-offs

- **Autonomy against a person in the loop.** Review moves earlier: to the manifest, the kit version, the IAM policy, and committed extensions. Fixed stop points stay.
- **Derived names against stored names.** Derivation removes values from stage files and catches drift. It ties the kit to Atlantis template versions. Section 8 covers pattern changes.
- **SSM secrets against plain files.** SSM removes secrets from disk. It adds an AWS read on every call that needs one, an IAM grant, and a setup step for the owner.

## 3. Current state

### 3.1 How the method grew

| Spec | What it added | What went wrong |
|------|---------------|-----------------|
| `0-0-8-pin-auth-page-cdn-script` | Agent-run read checks on `test` | The sandbox refused `git push`, so the owner pushed ([V:60, 100](../0-0-8-pin-auth-page-cdn-script/VERIFICATION.md)) |
| `0-0-8-revive-postdeploy-tests` | One `.env`, a runbook in `/tmp`, value scan and redaction ([D:637-655](../0-0-8-revive-postdeploy-tests/design.md)) | `None` line in CLI output |
| `0-0-8-prune-tests-and-ensure-automation` | `awsq` wrapper ([D:945-965](../0-0-8-prune-tests-and-ensure-automation/design.md)) | |
| BT | Two stage files, the clean-stage `unset` prefix, a scan gate bound to the staged tree, push to `beta`, rules in the **user** file | One model-judge refusal ([V:378-385](../0-0-8-check-bucket-access-tag/VERIFICATION.md)). Local gate covered one package. Two corrective pushes. Runbook in `/tmp` lost |
| RL | The `rl_*` function contract, a Live check with Cognito test users and cleanup, the Run record in `.agent-run/` | A stage log line printed in the session ([V:235](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md)). Live check blocked by origin protection ([V:166-180](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md)) |
| RA | A failing-deploy drill on `beta`, capped traffic, CloudWatch and CodeDeploy reads, 20 AWS-write denies, 18 lessons | Three shape slips ran without a prompt. Two mutations ran in parallel. One DF3 stop. A flaky test cost a corrective push ([V:111, 138, 247](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)) |
| `0-0-8-remove-read-lambda-permission` | No agent deploy, by decision ([PLAN:113](../0-0-8-remove-read-lambda-permission/PLAN.md)). Owner-run stage blocks that check themselves ([V:252-271](../0-0-8-remove-read-lambda-permission/VERIFICATION.md)) | |

### 3.2 What the owner did in each run

| Run | Before the run | During the run | After the run |
|-----|----------------|----------------|---------------|
| BT | About 40 rules in the user file | Allowed a ride-along commit, allowed `build_failure *` after a refusal, tagged a bucket | Owner tasks, merge to `main` |
| RL | About 30 rules | Fixed the profile page's custom domain | Browser check, owner tasks |
| RA | 54 allow and deny rules, levelled the refs | Answered DF3 after a stop | Owner tasks |

### 3.3 How Kiro decides and installs (official docs, fetched 2026-12-15 and 2026-12-16)

| Fact | Source |
|------|--------|
| `deny` > `ask` > `allow` > `evaluate`. No scope overrides another | [kiro.dev/docs/permissions](https://kiro.dev/docs/permissions.md) |
| Shell globs support only `*`. Commands are split at `;`, `&&`, `\|\|`, and `\|`, and each part is checked. Assignments are separate parts with no default allow | same |
| `approve-for-me` sends unmatched parts to a classifier. It never overrides `deny` | same |
| Rules cannot be committed. Agents can never write `~/.kiro/settings/` or `~/.kiro/workspace-roots/`. Writes to `.kiro/hooks` and `.kiro/powers` always ask | same |
| `PreToolUse` blocks with exit code 2. Hook files in `.kiro/hooks/` run in the IDE. Power-shipped hooks run only in Kiro CLI 3.9+ | [kiro.dev/docs/hooks/types](https://kiro.dev/docs/hooks/types.md), [/docs/powers/create](https://kiro.dev/docs/powers/create.md) |
| Powers install from a public GitHub folder URL (**Add Custom Power → Import power from a repository URL**). With no branch in the URL, Kiro installs from `main`. One repository can hold several powers. Updates use **Check for updates**. Tag pinning is not documented | [kiro.dev/docs/powers/installation](https://kiro.dev/docs/powers/installation.md) |
| No documented link installs a power from a repository URL. Catalog powers use `kiro.dev/launch/powers/add/?name=<name>`, whose parameters are not documented. MCP servers have a documented link: `kiro.dev/launch/mcp/add?name=…&config=…` | [/docs/powers](https://kiro.dev/docs/powers.md), [/docs/mcp/share](https://kiro.dev/docs/mcp/share.md) |
| Skills can be imported from a GitHub folder URL (a subdirectory, `main` by default) | [kiro.dev/docs/skills](https://kiro.dev/docs/skills.md) |
| Public registry submissions go through `kiro.dev/registry/submit`. No private registry format is documented | [/docs/powers](https://kiro.dev/docs/powers.md) |

### 3.4 Permission files today

- **User file** (`~/.kiro/settings/permissions.yaml`, 254 lines):
  - BT's spec rules, including this project's 14-name `unset` line (lines 190-245). These apply to every project on the machine.
  - Broad allows: `source *` (11), `rm *` (22), `echo *` (41), `node -e *` (57), `node *` (67), `cat *` (78), `python3 *` (80), `git *` (90), `set *` (98), `read *` (102), `gh api *` (112), `curl *` (114), `aws cloudformation *` (115), `aws cloudfront *` (117), `env` (135).
  - `policies: [approve-for-me]` (253-254).
- **Workspace file** (`~/.kiro/workspace-roots/7cfe3063d7236cf7/permissions.yaml`): about 120 entries, including one-off shapes (a multi-line `bash -c '…'` at line 30), `aws codepipeline *` (11), every `rl_*` rule, and the RA deny list.
- The `grep *.env-*` deny also blocks harmless names-only checks.

### 3.5 Pipeline facts

- Branch model `dev → test → beta → main` (AGENTS.md 4.1). `beta` is a PROD-type environment, so a guard must test `STAGE_ID`, never `DeployEnvironment`.
- `buildspec.yml` builds `tests/repo-checks`, five Lambda packages, and three layers. PostDeploy runs three packages.
- Run times: `test` about 8 to 9 minutes; `beta` 37 to 39 minutes, because of the gradual shift ([RL V:113, 206](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md), [RA V:87, 142](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)).
- `origin` is CodeCommit (`git-codecommit.us-east-2`). `github` is the public release mirror (`.github/workflows/release-gate.yml:12-13`, `docs/developer/release-process.md:90`). Agents must not touch it.
- The 14 stage variables are named in the `unset` line ([RL AD:31](../0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md)). Six of them can be derived or looked up (Section 3.6).
- `.env-test`, `.env-beta`, and `.agent-run/` are ignored only by the catch-all `.*` rule (`.gitignore:2`).

### 3.6 What Atlantis naming lets an agent derive

Sources: Atlantis MCP, `template-pipeline` v2.0.25, `template-pipeline-github` v2.0.7, `template-network-route53-cloudfront-s3-apigw` v0.2.1, `atlantis-sam-config-scripts` v0.0.22 (`ConfigManager.get_stack_name`), and this repository's `template.yml` and `template-configuration.json`.

| Item | Pattern | How |
|------|---------|-----|
| Pipeline | `P-J-S-Pipeline`, ARN `arn:aws:codepipeline:R:A:P-J-S-Pipeline` | Template resource `ProjectPipeline`, both source variants |
| CodeBuild projects | `P-J-S-Build`, `P-J-S-PostDeploy`, `P-J-S-Promote` | Pipeline template |
| Build log groups | `/aws/codebuild/P-J-S-Build`, `/aws/codebuild/P-J-S-PostDeploy` | Pipeline template modules |
| Application stack | `P-J-S-application` | Hard-coded in the pipeline's change-set actions |
| Pipeline stack | `P-J-S-pipeline` | SAM config scripts convention |
| Network stack | `P-J-S-network` | SAM config scripts convention. Confirm by lookup |
| Storage stack | `P-J-storage` (no StageId) | SAM config scripts convention |
| SSM app hierarchy | `${ParameterStoreHierarchy}${DeployEnvironment}/P-J-S/` | Pipeline parameter. `ParameterStoreHierarchy` is read from the pipeline stack's parameters |
| Tags | `atlantis:ApplicationDeploymentId = P-J-S` | `template-configuration.json:29` |
| Project resources (this repo) | `P-J-S-ReadFunction`, `-AuthFunction`, `-WebApi`, `-Users`, `-UserPool`, `/aws/lambda/<function>` | `template.yml:831, 1151, 672, 1058, 1096, 1250` |
| CloudFront domain and distribution ID | Network stack outputs `CloudFrontDomain`, `CloudFrontDistributionId` | Lookup |
| Custom API URL | Network stack output `CustomURLForApi` | Lookup |
| Project endpoints (this repo's MCP endpoint) | Application stack output `ApiEndpoint` (`template.yml:2497-2498`) | Lookup, declared in the manifest |
| Alarms without `AlarmName` | Generated by CloudFormation | Lookup through stack resources (`template.yml:2311, 2392, 2425, 2446`) |

What cannot be derived:
- **Branch to stage mapping.** The pipeline template says StageId "does not need to match RepositoryBranch or DeployEnvironment", so the manifest declares it.
- **Artifact bucket choice.** It is a free-form parameter, and the kit does not need it.
- **API Gateway ID**, for execution logs only. It comes from a lookup.

Upstream notes, not for this spec:
- The per-prefix artifacts bucket policy trusts role patterns (`CodePipelineServiceRole-${Prefix}-*`) that do not match the current `P-Worker-J-S-*` role names.
- No Atlantis template creates a read-only role per stage for an agent.

### 3.7 Atlantis MCP agent assets

- **Registry:** `application-infrastructure/src/lambda/read-function/config/agent-asset-types.js:40-69`. It defines `steering` (12 assets), `hooks` (`.kiro.hook`, `.json`, 0 assets), `agents-md` (0), and `skills` (8, flat `skills/{name}.md`). There is no `powers` type.
- **S3 layout:** `{namespace}/utilities/v2/agent_assets/{folder}/{name}` (`models/s3-agent-assets.js:41-47`).
- **Publishing:** assets are published by the `atlantis-with-kiro-ai` pipeline (`content/agent-assets/README.md` there), not by this repository.
- **Multi-file skills:** a skill with `scripts/` cannot be served as one flat file (`.kiro/skills/README.md`, "Publishing as agent assets").

## 4. Review

### 4.1 Architecture

The application is serverless and deploys only through the Atlantis pipeline on each branch (AGENTS.md 1, 4.2). The kit is developer tooling on the maintainer's machine. It deploys nothing, edits no platform template, and pushes only through git. The per-stage agent role is an identity the organization owns (Q15).

**Components and fit.**

| Component | Fit | Note |
|-----------|-----|------|
| Project manifest `.kiro/agent-deploy.json` (committed, no identifiers) | Fits | Lists the templates in use, branch-to-stage mapping, variable names and classes, gate packages, caps, endpoint lookups, and allowed SSM roots |
| Naming module | Fits | Derives names from the patterns in Section 3.6. Pinned to the template major versions it knows. Confirms each name with a describe call |
| `ad` executable and shim | Fits | The kit is versioned. A committed shim `.kiro/agent-deploy/ad` finds the kit (workspace skill first, then the installed power) and checks the pinned checksum. Every project uses the same command text, so rules are identical |
| Project extensions `.kiro/agent-deploy/ext/*.sh` | Fits | The small amount of agent-written code the owner allowed (decision 2) |
| Per-run state `.agent-run/<run-id>/` | Fits | Git-ignored, mode `0700` |
| `PreToolUse` guard hook in `.kiro/hooks/` | Fits (V1) | Committed and deterministic. Can also be published as a `hooks` asset in the Atlantis MCP |
| Per-stage agent IAM roles and agent git identity | Fits | Kit template `agent-access.yml`, deployed by an administrator as `P-J-agent-access` through the SAM config scripts (decision 22). No Atlantis template has one today |
| Agent git identity with a `main` deny | Fits | CodeCommit `codecommit:References` ([AWS docs](https://docs.aws.amazon.com/codecommit/latest/userguide/how-to-conditional-branch.html)), or a GitHub ruleset |
| SSM secret references | Fits | The Atlantis pattern already keeps configuration in Parameter Store |
| Standard agent-run policy | Fits | Replaces requirement blocks that each spec rewrote |
| Atlantis MCP `powers` asset type | Fits (spin-off) | Discovery through the existing server, no new server (decision 14) |

### 4.2 Security

OWASP names three root causes of excessive agency: too much functionality, too many permissions, and too much autonomy ([OWASP LLM06:2025](https://owasp.org/www-project-top-10-for-large-language-model-applications/2_0_vulns/LLM06_ExcessiveAgency.html)). The OWASP Top 10 for Agentic Applications (December 2025) adds goal hijack (ASI01), tool misuse (ASI02), identity and privilege abuse (ASI03), and human-agent trust exploitation (ASI09). The AWS Agentic AI Lens asks for agent identities separate from human ones and least privilege at each layer ([AGENTSEC03-BP02](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec03-bp02.html), [BP03](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec03-bp03.html)).

| Threat | Today | Control (layer) |
|--------|-------|-----------------|
| A change reaches prod (ASI03) | Instructions and deny patterns. Profiles unchecked | **IAM**: per-stage roles allow reads only on `P-J-test-*` or `P-J-beta-*` resources, with an explicit deny on writes and on `*-J-prod-*`. During the transition (decision 5), owner profiles are allowed for reads at once and for pushes under decision 23 |
| Push to `main`, force push, history rewrite | Kiro deny patterns with known gaps | **Git host**: separate agent git identity that cannot push to `main`. Kiro denies as a second layer |
| A secret leaks | Values loaded into the agent's shell | **Process**: `ad` reads stage files and SSM inside a child process started with a cleaned environment, and prints allowlisted fields only. With SSM, no secret sits on disk. The commit scan fetches the secrets in a child process and compares fixed strings |
| SSM access becomes a path to application secrets | n/a | IAM grants `ssm:GetParameter` only under the manifest's roots (default `/DEV/`), and `kms:Decrypt` only through SSM (`kms:ViaService`). The application's `${hierarchy}TEST/…` and `PROD/…` paths stay out of reach. Raw `aws ssm get-parameter` stays denied in Kiro |
| Instructions injected through logs or HTTP bodies (ASI01) | Allowlisted log lines | Keep the allowlist. Never print raw bodies |
| Unplanned traffic (ASI02) | Caps by instruction | `ad request` is the only traffic path: HTTPS, manifest caps, request log. The hook blocks raw `curl` to stage hosts |
| Agent-written code misbehaves (ASI05) | Bodies written each spec | Reviewed kit plus checksum. Project extensions are committed, read-only, and refused when dirty (decision 29) |
| Approval fatigue and judge inconsistency (ASI09) | 54 rules per run | Three generated rules plus the hook. `approve-for-me` stays on and never overrides `deny` (decision 8) |
| Parallel calls on one stage | Lesson 18 | A per-stage lock in `.agent-run/` |

**Fail closed.** `ad` refuses to run when any of these is true:
- a required variable is empty;
- `STAGE_ID` is not on the manifest's allowlist, or matches a forbidden pattern (`^p`);
- the caller account from `sts get-caller-identity` differs from `ACCOUNT_ID`;
- the stage file is not git-ignored, or not mode `0600`;
- an SSM reference is outside the allowed roots or does not resolve;
- the kit checksum differs;
- an argument fails its pattern.

An audit trail comes from the agent role's session name (for example `agent-<run-id>`), which shows every agent call in CloudTrail (NIST SP 800-53 AU-2, AU-12).

**Residual risk.** Until S2 removes the broad allows (`source *`, `aws cloudformation *`, `curl *`), an agent using owner profiles can still run raw commands that `ad` would refuse. The hook narrows this. Pushes on owner profiles therefore wait until S2 is done and the hook is proven (decision 23).

### 4.3 Software engineering

- **Stable contract.** Operation names and arguments are the public API, versioned with semver.
- **One source.** The manifest generates the rule snippet, the hook's tables, the scan list, and the docs table.
- **Naming module.** It is a table of patterns per template and major version (`pipeline@2`, `pipeline-github@2`, `network@0.2`), not code spread across operations. Preflight compares the pipeline and network stacks' template versions with the table and stops on an unknown major version. If the stack shows no template version, preflight relies on the describe-call confirmation.
- **Lessons become code** (RA AD:25-48): `--no-paginate`, the full-package gate with TEST and PROD, line allowlists, epoch times, state for carried values, skipping echoed buildspec text, and metrics to prove which version answered. Project lessons, such as known flakes and their seeds, go in the manifest.
- **Testing.** Jest, as the workspace rule requires. `ad` runs through `execFile` against a temporary repository, with fake `aws`, `git`, and `curl` on `PATH`. Every spawn gets a timeout, property tests get few runs, and no test calls `npm test`. Run `shellcheck` when it is installed. The kit ships its tests.
- **Portability (decision 1).** Bash for dispatch. Time, JSON, and redaction in one Node helper with no npm dependencies, which removes GNU `date -d`. Linux is the target, macOS is best effort, and Windows only through WSL.
- **Stage-file parsing.** `ad` parses `NAME=value` lines and never `source`s the file, so a stage file cannot run code. The format stays valid for a shell, so the owner's own scripts can still `set -a; . ./.env-test; set +a`.
- **Docs to keep in sync.** SKILL.md and references, the Contents table in `.kiro/skills/README.md`, a new `docs/developer/agent-run-deploys.md`, and CHANGELOG.md under v0.0.8.

### 4.4 Cloud engineering

**IAM actions (read, per stage role).**

| Module | Actions |
|--------|---------|
| core | `codepipeline:ListPipelineExecutions`, `GetPipelineExecution`, `ListActionExecutions`; `codebuild:BatchGetBuilds`; `logs:FilterLogEvents`, `DescribeLogStreams`; `cloudformation:DescribeStacks`, `DescribeStackResource(s)`, `DescribeStackEvents`; `sts:GetCallerIdentity` |
| secrets | `ssm:GetParameter` on `arn:aws:ssm:R:A:parameter/DEV/*` (manifest roots); `kms:Decrypt` with `kms:ViaService = ssm.R.amazonaws.com` |
| aws-read-extra | `cloudwatch:DescribeAlarms`, `DescribeAlarmHistory`, `GetMetricStatistics`; `codedeploy:GetDeploymentGroup`, `ListDeployments`, `GetDeployment`; `lambda:GetFunctionConfiguration` |
| preflight | `iam:SimulatePrincipalPolicy` on the role itself |
| live-user (v1.1, opt-in) | RL Rq12.4-12.5, on `test` only, in a separate statement |

- **Scope by name.** Stacks, pipelines, build projects, and log groups follow `P-J-S-*`, so each role can be scoped to its stage. Some reads may need `*` (for example `cloudwatch:DescribeAlarms`). Check each action in the Service Authorization Reference when writing the template.
- **Prod in the same account.** Explicit deny on write verbs, and a deny on resources named `*-J-prod-*`. Separate prod accounts are stronger ([AWS SRA account boundaries](https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture-generative-ai/account-and-trust-boundaries.html)). That is an organization decision.
- **Who hosts the role.** The research found no Atlantis template for it. Putting the role in the application stack is possible (the CloudFormation service role allows `iam:*` on `P-J-S-*`), but then anyone who can push to `test` can widen it. So the roles live in a separate `P-J-agent-access` stack that an administrator deploys (decision 22, Section 6.7).
- **GitHub-source pipelines.** A push to the GitHub branch starts the pipeline through CodeConnections (`template-pipeline-github`). The manifest names the push remote, and branch protection is a GitHub ruleset (decision 26).
- **SSM.** Standard-tier parameters have no extra cost. Each `ad` call that needs a secret makes one `GetParameter` call. No secret is cached on disk.
- **Polling, notifications, cost.** One pipeline read per minute per stage. Alarm emails during drills (RA Rq7.6). The kit creates no resources.

## 5. Gaps and observations

- **No `SPEC.md`.** This plan quotes the request and the answers.
- **Prior decision changed.** Earlier specs forbade any SSM read. Decision 21 allows reads only under the manifest's roots and only inside `ad`. The agent-run policy must say so explicitly.
- **Install link.** Kiro documents no one-click link for a power from a repository URL. The link is the GitHub folder URL with import steps (decision 27). That is a little short of one click, and it is the closest documented option.
- **AGENTS.md 2.1 and 3.1.** The `agent-access.yml` template creates IAM roles, which AGENTS.md keeps out of application repositories when they are account-level or meant for administrators. This template is project-scoped (`P-J-*` names), it ships with the kit rather than in the application stack, and an administrator deploys it through the SAM config scripts, so it fits those rules.
- **Stale and cross-project rules** in the user file (Section 3.4). Cleaned up in migration step 2 (decision 15).
- **Session transcripts** in `~/.kiro/sessions/` keep anything an agent printed. Prevention matters more than redaction.
- **Atlantis upstream notes** (Section 3.6): the role-pattern mismatch in the artifacts bucket policy, and no agent-role template. These go to the Atlantis template repository as issues, not edits (AGENTS.md 2.1).
- **`test-requirements.md`** suggests `git stash` (`:113-120`). Note only (decision 15, S5).

## 6. Proposed approach

### 6.1 Layout

In this repository during the build (decision 4):

```text
.kiro/skills/agent-deploy/
  SKILL.md                         When to use, run lifecycle, stop rules, record rules
  scripts/ad                       Dispatcher (bash)
  scripts/ad-node.mjs              Redaction, JSON, time, dotenv parsing (no npm dependencies)
  scripts/naming/atlantis.json     Name patterns per template and major version
  scripts/modules/core.sh          Stage loading, secrets, scan, commit gate, pipeline, build, stack, logs
  scripts/modules/aws-read-extra.sh
  scripts/modules/traffic.sh
  scripts/hooks/pretooluse-guard.mjs
  references/manifest.schema.json
  references/agent-run-policy.md   Standard authority and secret rules that specs cite
  references/record-template.md
  templates/agent-access.yml       Per-stage agent roles and agent git role (Section 6.7)
  references/lessons.md
  tests/                           Jest suite with fake aws, git, curl
.kiro/skills/agent-deploy-setup/
  SKILL.md                         Writes the manifest, shim, hook, .gitignore lines; prints the rules
```

Published layout in `atlantis-with-kiro-ai`:

```text
powers/agent-deploy/
  plugin.json
  skills/agent-deploy/…            Same as above
  skills/agent-deploy-setup/…
```

In each project that uses it:
- `.kiro/agent-deploy.json`: the manifest, committed.
- `.kiro/agent-deploy/ad`: the shim, committed.
- `.kiro/agent-deploy/ext/*.sh`: project extensions, committed.
- `.kiro/hooks/agent-deploy-guard.json`: the hook, committed.
- `.env-test`, `.env-beta`: stage files, git-ignored.
- `.agent-run/`: run state, git-ignored.

### 6.2 Command contract

| Kind | Form | Notes |
|------|------|-------|
| Stage operation | `.kiro/agent-deploy/ad test <op> [args]`, `… beta <op> [args]` | `ad` starts a child process with a cleaned environment, parses one stage file, resolves its secret references, derives names, checks `STAGE_ID` and the caller account, and runs the operation |
| Local operation | `.kiro/agent-deploy/ad local <op> [args]` | Runs with every manifest variable removed: gate, refs, ride-along, preflight |
| Commit | `git add -- <paths>`, then `… ad local commit <msg-file>` | Scans the staged diff and the message against each stage's values and secrets in separate child processes. Runs `git commit -F` only if every scan is clean |
| Push | plain `git push <remote> dev`, `… dev:test`, `… <sha>:refs/heads/beta` | Kept visible to Kiro denies and the hook. `ad <stage> prepush <ref>` runs the idle, fetch, ancestor, and ride-along checks first |
| Other | plain reads (`git log`, `git status`, `ls`) | No stage file |

There is one mutating command per tool call (lesson 18). A refused or prompting command stops the run (decision 6).

### 6.3 Operation catalog (core)

| Operation | Replaces | Prints |
|-----------|----------|--------|
| `local preflight` | names, tool, start-state, and rule checks | `ok`, `WARN`, or `STOP` per check (Section 6.8) |
| `local selftest` | none | Each operation against the fakes |
| `local gate <package\|all> <TEST\|PROD>` | `rl_local_gate` | Lint and Jest summaries, process counts. A known flake re-runs once alone |
| `local commit <msg-file>` | `rl_scan` ×2, `rl_hash_ok`, `git commit` | `scan ok <stage>` per stage and the commit SHA, or `MATCH <name> in <file>` |
| `local ride-along <base> <head>` | `rl_ride_along` | `ride-along ok` or `STOP: <path>` |
| `local refs` | `rl_beta_refs` | Branch positions, then `level` or `STOP` |
| `<stage> names` | parts of `stage_init` | Each derived name **as an expression** (`${P}-${J}-${S}-Pipeline`) with `exists` or `missing`. Never the value |
| `<stage> probe` | `rl_probe` | One line per read action, plus the IAM simulation per forbidden write |
| `<stage> prepush <ref>` | idle, ancestor, ride-along | `prepush ok` or `STOP: …` |
| `<stage> exec-for-sha <sha>` | `rl_exec_for_sha` | Execution ID, also written to state |
| `<stage> poll <exec-id> <polls>` | `rl_poll` | One status per poll |
| `<stage> actions <exec-id>` | `rl_actions` | Stage, action, status, times |
| `<stage> build-lines <exec-id> <action>` | `rl_build_lines` | Allowlisted, masked lines |
| `<stage> build-failure <exec-id> <action>` | `rl_build_failure` | Failure context without echoed buildspec text |
| `<stage> stack-status [application\|network\|pipeline]` | `rl_stack_status` | `StackStatus` |
| `<stage> log-scan <logical-id> <start> [end] <pattern-set>` | `rl_log_scan` | Counts, then masked lines when the count is not zero |
| `<stage> request <request-id>` | `rl_discover` | `<utc> <stage> <request-id> http=<n> curl_exit=<n>`. HTTPS only, capped, logged |
| `<stage> alarms [<sha>]` | `rl_alarm_states` | `<logical id> <state>` |
| `<stage> x <ext> <op> [args]` | spec runbook functions | Whatever the extension prints, through the same masking |

### 6.4 Manifest and stage files (example for this repository)

`.kiro/agent-deploy.json`, committed:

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
    "PREFIX": "identifier", "PROJECT_ID": "identifier", "STAGE_ID": "identifier",
    "REGION": "identifier", "ACCOUNT_ID": "identifier", "PROFILE": "identifier",
    "MCP_API_KEY": { "class": "secret", "stages": ["test", "beta"], "source": "ssm" },
    "AGENT_TEST_EMAIL": { "class": "pii", "stages": ["test"], "source": "ssm" }
  },
  "ssmRoots": ["/DEV/"],
  "endpoints": {
    "mcp": { "stack": "application", "output": "ApiEndpoint" },
    "site": { "stack": "network", "output": "CloudFrontDomain" }
  },
  "requests": { "discover": { "endpoint": "mcp", "method": "POST", "body": "fixtures/discover.json" } },
  "gate": { "packages": ["tests/repo-checks", "src/lambda/auth-function", "…"], "environments": ["TEST", "PROD"] },
  "knownFlakes": [],
  "caps": { "requestsPerStageHour": 45, "correctivePushes": 3 },
  "modules": ["core", "aws-read-extra", "traffic"]
}
```

`.env-test`, git-ignored, mode `0600`:

```bash
PREFIX=<prefix>
PROJECT_ID=<project-id>
STAGE_ID=test
REGION=us-east-2
ACCOUNT_ID=<account-id>
PROFILE=<agent-or-owner-profile>
MCP_API_KEY=ssm:/DEV/local-keys/<project-id>-test/ATLANTIS_MCP_API_KEY
AGENT_TEST_EMAIL=ssm:/DEV/<prefix>-<project-id>-test/AGENT_TEST_EMAIL
```

`PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, and `MCP_ENDPOINT` leave the stage files. They are derived or looked up. A stage file may still set one of them as an override, for example a custom domain during a migration. `ad` then prints `override: <NAME>`.

A spec adds `.kiro/specs/<spec>/agent-run.json`. It holds the commit prefix, the ride-along allowlist, extra modules, extra caps, and the DF decisions with defaults.

### 6.5 Permission rules (generated, installed once per project by a person)

`ad local rules` prints the snippet, and preflight checks that it is installed in the workspace file.

- **Allow:**
  - `".kiro/agent-deploy/ad local *"`, `".kiro/agent-deploy/ad test *"`, `".kiro/agent-deploy/ad beta *"`
  - `git push <remote> dev`, `git push <remote> dev:test`, `git push <remote> *:refs/heads/beta`
- **Deny:**
  - the git denies from BT, RL, and RA;
  - direct sourcing or reading of stage files;
  - `env`, `printenv`;
  - raw `aws ssm get-parameter*` and `aws secretsmanager get-secret-value*`;
  - the RA AWS-write list.

### 6.6 Guard hook (`PreToolUse`, matcher `shell`, proven by V1 in the pilot)

The hook reads the manifest and blocks, with exit code 2 and a reason, a command that does any of these:
- sources or reads a stage file directly;
- names a stage ID or profile outside the manifest;
- pushes to anything other than the three refspecs on the push remote, or touches a `neverTouchRemotes` entry;
- uses an AWS write verb;
- calls `aws ssm` directly;
- sends `curl` to a host the manifest's endpoints resolve to.

### 6.7 Identity setup

**The `agent-access.yml` template** ships in the kit's `templates/`. An administrator deploys it once per Prefix and ProjectId as the stack `P-J-agent-access`, through the organization's SAM config scripts, so the usual tags apply (decision 22). The agent cannot change this stack: it is not in the application stack, and no pipeline deploys it.

| Item | Detail |
|------|--------|
| Parameters | `Prefix`, `ProjectId`, `AgentStageIds` (default `test,beta`), `ProdStageIdPattern` (default `prod`), `AgentPrincipalArns` (the people or SSO roles allowed to assume the agent roles), `SsmRoots` (default `/DEV/`), `SourceType` (`codecommit` or `github`), `RepositoryName` (CodeCommit only) |
| Stage roles | `P-J-<stage>-AgentReadOnly` for each stage in `AgentStageIds`. Trust: `AgentPrincipalArns`, with a session name required, so CloudTrail shows `agent-<run-id>`. Permissions: the Section 4.4 module statements scoped to `P-J-<stage>-*` names, `ssm:GetParameter` under `SsmRoots`, `kms:Decrypt` through SSM only, `iam:SimulatePrincipalPolicy` on itself. Explicit deny on write verbs and on `*-J-<ProdStageIdPattern>-*` resources |
| Git role (CodeCommit) | `P-J-AgentGit`. Allows `codecommit:GitPull` and `GitPush` on the repository. Denies `GitPush` on `refs/heads/main` with the documented `Null` condition. Not created when `SourceType` is `github` |
| GitHub source | The template creates nothing. The setup skill documents a ruleset that limits `main` to the owner, and a fine-grained token for the agent that can push only to this repository |
| Outputs | The role ARNs. The setup skill prints the `~/.aws/config` profile entries (`role_arn` and `source_profile`), and the owner adds them |

The stage files then name the agent profiles. The CodeCommit credential helper for the agent uses the git role's profile.

**Transition (decision 5).** Until the stack exists, owner profiles may be used, and every preflight prints `WARN: owner profile`. Read-only runs, including the pilot, may run at once. Pushes are allowed only after S2 has removed the broad AWS and `source` allows and V1 has proven the hook (decision 23).

### 6.8 Preflight (`ad local preflight`)

1. Kit checksum and version against the manifest. Tool versions. The Kiro version if it can be read.
2. Stage files: present, git-ignored, mode `0600`. Names match the manifest for each stage. A stage-only secret appears in no other stage's file.
3. The agent's shell holds no manifest variable (V7).
4. The rule snippet is installed. The hook is installed and enabled.
5. Refs: current branch is `dev`, plus branch positions, ride-along state, and a clean index.
6. Per stage:
   - the caller account matches `ACCOUNT_ID`;
   - `names` reports every derived name as `exists`;
   - the template versions match the naming table;
   - each SSM reference resolves, with no value printed;
   - `probe` passes;
   - the identity is the agent role, or `WARN: owner profile` during the transition;
   - the pipeline is idle.
7. A summary for the Record, with no values.

### 6.9 Run lifecycle (in SKILL.md)

1. Preflight.
2. Local gate.
3. Commit.
4. `prepush`, then push `dev` and `dev:test`.
5. Poll, actions, build lines.
6. Spec checks on `test`, then the test gate.
7. `prepush beta` with the verified SHA, then push `beta`.
8. Poll and run the checks on `beta`.
9. Write the Record and the owner tasks.

Decisions that may stop a run are declared before it starts, as DF items with defaults in `agent-run.json`.

### 6.10 Record

`references/record-template.md` gives each `VERIFICATION.md` these sections:
- Summary, with kit version and run ID
- Preflight
- Local gate
- One table per stage
- Carried values
- Requests
- Deviations, with the exact refusal text
- Owner tasks

Names appear as expressions, accounts as `<account-id>`, test users as "agent user N", and times in UTC only.

### 6.11 Modules and extensions

- **v1:** `core` (including secrets and naming), `traffic`, and `aws-read-extra` (decision 10).
- **v1.1:** `live-user`, opt-in.
- **Drills:** project extensions that use `traffic` and `aws-read-extra`.
- **Extensions:** committed shell files that call kit helpers (`ad_aws`, `ad_mask`, `ad_request`, `ad_name`). They never read stage files directly and make no AWS writes. They are reached through `ad <stage> x <ext> <op>`.

### 6.12 Packaging and discovery

- Build and test in this repository (decision 4).
- Publish `powers/agent-deploy/` to `atlantis-with-kiro-ai`.
- Users install it with **Add Custom Power → Import power from a repository URL**, using the folder URL (`https://github.com/63Klabs/atlantis-with-kiro-ai/tree/main/powers/agent-deploy`). Updates use **Check for updates**.
- Spin-off **S1** adds a `powers` asset type to the Atlantis MCP. It holds metadata only: name, version, description, folder URL, and install steps, so multi-file content need not be served. S1 also publishes the guard hook as a `hooks` asset. The Atlantis MCP static site shows the same folder URL with a copy button and the steps (decision 27).
- No submission to the public Kiro registry (decision 27).
- **S3** (multi-file skills) stays separate, and the power does not need it.

### 6.13 Migration in this repository

1. Write the manifest, the shim, and the hook. Move the secrets to SSM under `/DEV/…` (an owner task, using `aws ssm put-parameter --type SecureString`). Trim the stage files.
2. Install the generated rules in the workspace file. Remove the BT, RL, and RA rules and review the broad allows in both files (owner task, decision 15).
3. Run the read-only pilot on `test` and `beta` on owner profiles (decision 13). It covers preflight, names, probe, idle, and the newest execution's actions and build lines. It proves V1, V2, V4, V8, and V9, and runs V3 with the owner's approval. No push, no traffic.
4. Owner task: deploy `P-J-agent-access` (Section 6.7), add the profile entries, and point the stage files at the agent profiles. Re-run preflight. The `WARN: owner profile` line must be gone. V10 is proven here.
5. Record steps 1 to 4 in this spec's `VERIFICATION.md`.
6. Mark the three AGENT-DEPLOY.md files historical. Do not rewrite them.

Pushes by agents start with the next real spec. They need step 2 done and V1 proven (decision 23). Step 4 is not required for them.

### 6.14 Tests

- **Unit tests per operation, with fakes:** argument validation, output allowlists, masking, `STOP` paths, the lock, naming derivation for every template variant, SSM reference parsing, and root enforcement.
- **Property tests with few runs:**
  - no manifest value or secret ever reaches stdout or stderr;
  - the scan finds every planted value;
  - arguments with shell metacharacters are refused;
  - stage files with shell code are not executed.
- **Hook tests:** allowed and blocked command samples.
- **Schema and drift tests:** a manifest schema test, and a test that the generated rules match the operation list.

### Resources

| Resource | Origin | Fit | Alternative considered |
|----------|--------|-----|------------------------|
| `ad` executable, shim, modules | Recommended, decision 2 | Fits | MCP server (ruled out, decision 14). Agent-written runbooks (allowed only as extensions) |
| Naming module | Q1 | Fits | Names stored in stage files (today) |
| Project manifest | Recommended | Fits | Per-spec design values |
| SSM secret references | Q11 | Fits | Secrets in stage files (today) |
| `.kiro/hooks` guard | Recommended | Fits (V1) | Classifier only |
| Workspace permission rules | Request | Fits | User-file rules (today) |
| `agent-access.yml` stack (per-stage agent roles, agent git role) | Decisions 5, 22 | Fits | Application stack. Identity Center permission sets. Owner profiles (transition only) |
| `main` push deny on the git host | Decision 6 | Fits | Kiro denies only |
| Kiro power in `atlantis-with-kiro-ai` | Decision 3 | Fits | Single copied skill |
| Atlantis MCP `powers` asset type | Q3, S1 | Fits | New MCP server (ruled out) |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Lock file per stage | Include | Closes lesson 18 for mutating calls | S | Low |
| Hook denies direct stage-file sourcing and `aws ssm` | Include | `ad` does all loading | S | Low |
| Narrow push allows to three refspecs | Include | Today `git *` is allowed | S | Low |
| S1. Atlantis MCP: `powers` asset type with metadata and folder URL, and publish the guard hook as a `hooks` asset | Spin off (create separately, this repository) | Decisions 3 and 14 | M | Low |
| S2. Clean up the user and workspace permission files | Folded into migration step 2 as an owner task | Decision 15 | S | Low |
| S3. Multi-file skill content in Atlantis agent assets (WS5a) | Spin off (create separately) | Decision 15. Not needed by the power if S1 serves metadata | M | Medium |
| S4. Fix the two known flaky tests | Spin off: a separate small spec in v0.0.8 (decision 28) | Each one cost a corrective push | S | Low |
| S5. `test-requirements.md` and `git stash` | Note | Decision 15 | S | Low |
| U1. Atlantis templates: role-pattern mismatch in the per-prefix artifacts bucket policy | Note. Report to the Atlantis template repository | Upstream, not editable here (AGENTS.md 2.1) | S | Low |
| U3. Enforce the Atlantis parameter rule (local reads of `DEV` only) for every developer and agent identity, through an SCP or a permission boundary on developer roles | Note. Belongs to the organization's administrators, not this repository (AGENTS.md 2.1) | Today the rule holds only by convention, and owner profiles in Transition mode are not bound by the agent roles' denies | M | Low |
| U2. Offer `agent-access.yml` upstream as an Atlantis service-role template | Spin off: an issue in the Atlantis template repository after v1 (decision 22) | One upstream home for the role | M | Low |
| V7 root cause (inherited stage values) | Note | `ad` makes it harmless | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| The hook gets the wrong input in the IDE, or does not block (V1) | Verify in pilot step 1. Until then, rules and IAM are the layers, and preflight reports the hook as unproven |
| A template's naming changes in a new version | Pattern table per major version. Preflight stops on an unknown major version and confirms every name with a describe call |
| A derived name points to the wrong stage | Names are built from the stage file's `STAGE_ID`, which is checked against the manifest. The caller account is checked. Tags (`atlantis:ApplicationDeploymentId`) can be compared on the stack |
| SSM grant too wide | IAM resource limited to the manifest roots. `kms:ViaService`. The root is checked in code too |
| A secret is missing in SSM when a run starts | Preflight resolves every reference before any push |
| Transition on owner profiles lasts too long | Every preflight prints `WARN`. Pushes wait for S2 and V1 (decision 23). The `agent-access` stack is a migration step with an owner task |
| A single `ad test *` rule allows any operation | Writes exist only in opt-in modules, extensions are read-only, and IAM bounds the role |
| A kit bug affects every project | Semver, a pinned major version, checksum, self-test before each run, tests in CI |
| No one-click install link exists for a repository power | The folder URL with import steps, listed by the Atlantis MCP and on its static site (decision 27) |
| Lessons specific to one project leak into the kit | Project data lives only in the manifest |

## 9. Locked decisions

| # | Decision | Source | Rationale |
|---|----------|--------|-----------|
| 1 | Target Atlantis projects (CodePipeline, CodeBuild, CloudFormation; CodeCommit and GitHub sources) in Kiro IDE and CLI. Linux first. Keep the core generic and cross-platform where it does not hinder Kiro on Linux. Derive all resource names from Atlantis naming and the templates in use | Q1 | R7, R8, R9 |
| 2 | A reviewed, versioned `ad` executable with generated rules and a guard hook. No MCP server. A small amount of agent-written code per project is allowed | Q2 | R11, R12 |
| 3 | Export as a Kiro power with two Agent Skills. The guard hook goes into each project's `.kiro/hooks/`. Discoverable through the Atlantis MCP and installable from a link | Q3 | R2, R10 |
| 4 | Build in this repository under `.kiro/skills/agent-deploy/` and `agent-deploy-setup/`, tested in the Build stage. Publish to `atlantis-with-kiro-ai` after the pilot | Q4 | |
| 5 | Dedicated per-stage agent roles are required for unattended runs. Start with owner profiles as a transition | Q5 | R4 |
| 6 | Block pushes to `main` on the git host with a separate agent git identity. Kiro denies stay as a second layer | Q6 | R4 |
| 7 | Three Kiro rules (`local`, `test`, `beta`) plus the hook. New operations need a kit release, not a rule | Q7 | R6 |
| 8 | Keep `approve-for-me` on | Q8 | |
| 9 | Carried values go to `.agent-run/<run-id>/state.json` and are printed. Arguments stay explicit | Q9 | Lesson 13 |
| 10 | v1 modules: `core`, `traffic`, `aws-read-extra`. `live-user` in v1.1, opt-in. Drills stay extensions | Q10 | |
| 11 | Keep `.env-<stage>` at the repository root in plain dotenv format, parsed and never sourced by `ad`. Explicit `.gitignore` lines. Secrets come from SSM paths under allowed roots (decisions 21 and 25) | Q11 | See Section 6.4. The hyphen form also keeps frameworks that auto-load `.env.<mode>` (Vite, Next.js under `NODE_ENV=test`) from picking up agent files. A `.sh` suffix is not needed, because the files stay valid for `set -a; . ./.env-test; set +a` in the owner's own scripts |
| 12 | Specs cite a versioned `agent-run-policy.md` and write only their differences, plus `agent-run.json`. No AGENT-DEPLOY.md | Q12 | R6 |
| 13 | Pilot read-only first, then the next real spec end to end | Q13 | |
| 14 | No new MCP server. Use the Atlantis MCP for discovery and installation. A new Atlantis MCP tool only after evaluation | Q14 S1 | R11 |
| 15 | S2 folded into migration as an owner task. S3 created separately. S4 fixed. S5 note only | Q14 | |
| 16 | Agents act on `test` and `beta` only. Prod is never read or written | Request; BT Rq19.2, RL Rq12.7, RA Rq7.4 | R4 |
| 17 | Branch order `dev → test → beta`. No `main`, no remote in `neverTouchRemotes`, no force push, rebase, amend, or reset | AGENTS.md 4.1; BT Rq19 | |
| 18 | Stage values and secrets are never printed, recorded, or committed. Commits pass a scan against every stage's values and secrets | BT Rq20-21, RL Rq13, RA Rq8 | |
| 19 | A refused or prompting command stops the run and is recorded as given | RA lesson 12 | |
| 20 | Rules are installed by a person. The kit only prints and checks them. New tests are Jest, run through the binary under `timeout` | kiro.dev/docs/permissions; workspace test rules | |
| 21 | SSM reads are allowed only inside `ad`, only under the manifest's roots, and never print a value. Raw `aws ssm` calls stay denied. This replaces the earlier blanket rule of no SSM reads. Atlantis rule (owner, 2026-12-16): `DEV` paths may be read locally; `/TEST/`, `/PROD/`, and `${ParameterStoreHierarchy}TEST/` and `PROD/` are for deployed applications only. `ad` refuses those paths. The agent roles deny `ssm:GetParameter*` on them, deny `ssm:GetParametersByPath` everywhere, and deny `kms:Decrypt` by the `PARAMETER_ARN` encryption context | Q11, review | R13 |
| 22 | An administrator deploys the kit's `agent-access.yml` template once per Prefix and ProjectId as `P-J-agent-access`, through the SAM config scripts. It creates the per-stage agent roles and, for CodeCommit sources, the agent git role. Offer it upstream as an Atlantis service-role template later (U2, as an issue) | Q15 | Outside what the agent can change. Follows how Atlantis deploys shared roles. One place for both stages |
| 23 | During the transition on owner profiles, read-only runs may start at once. Agent pushes are allowed once S2 has removed the broad AWS and `source` allows and V1 has proven the hook | Q16 | A push changes nothing outside the pipeline. S2 and the hook close the path for raw AWS commands |
| 24 | The committed manifest holds only template choices, branch mapping, variable names and classes, caps, endpoints, and SSM roots. Prefix, ProjectId, Region, AccountId, and profiles stay in the git-ignored stage files | Q17 | Works for public and private repositories. The scan rules stay as before |
| 25 | One SSM reference per variable (`NAME=ssm:/path`), under the manifest's roots. Default root `/DEV/`. A project's own secrets follow the Atlantis parameter convention `${ParameterStoreHierarchy}DEV/${PREFIX}-${PROJECT_ID}-${STAGE_ID}/<VARIABLE_NAME>` (`/DEV/P-J-S/<VARIABLE_NAME>` with hierarchy `/`). Keys shared across projects may use any path under a root, as `/DEV/local-keys/…` does here. One variable name per secret in every Stage (`MCP_API_KEY`) | Q18; owner, 2026-12-16 | Explicit in the file. One IAM prefix. Matches the hierarchy the Atlantis templates use |
| 26 | GitHub-sourced projects are supported through `template-pipeline-github` and CodeConnections. The push remote is GitHub, and `main` is protected by a GitHub ruleset | Q19 | R9 |
| 27 | Install from the GitHub folder URL in `atlantis-with-kiro-ai`, listed by the Atlantis MCP (S1) and on its static site. No submission to the public Kiro registry | Q20 | The kit is specific to Atlantis |
| 28 | The two flaky tests are fixed in a separate small spec in v0.0.8 | Q21 | Keeps this spec's scope about the kit |
| 29 | Project extensions are committed files in `.kiro/agent-deploy/ext/`. They use read-only kit helpers and never read stage files. `ad` refuses an untracked or modified extension. Preflight lists extensions changed since the last Record | Q22 | The review happens in the diff, and IAM bounds what an extension can call |

**Industry practice for stage files (asked in Q11).** The de facto format is the dotenv `KEY=value` file from the Ruby dotenv gem. Teams usually keep one file per environment at the repository root, git-ignored, with a committed example that has no values. The 12-factor guidance keeps config out of code and secrets out of files where a secret store exists. The plan follows all of these, with two differences. The setup skill keeps the example inside `references/`, because the repository's `.*` ignore rule would hide a root `.env-*.example` file. Secrets move to SSM.

## 10. Open questions and recommendations

No open questions. Q1 to Q22 are answered and recorded in Section 9.
