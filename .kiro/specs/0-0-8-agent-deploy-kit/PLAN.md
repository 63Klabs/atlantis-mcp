# Reusable kit for agent-run deploys and checks on test and beta

> **Status**: Draft, 14 open questions
> **Source of intent**: the owner's request in chat on 2026-12-15 (quoted in Section 1), plus the three AGENT-DEPLOY.md files it names. This directory has no `SPEC.md`. The plan treats the request as given intent. It treats the "Carrying this into a skill" proposals in [rollback-alarms AGENT-DEPLOY.md:329-352](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md) as proposals to review, because an agent wrote them.
> **Reviewed against**: `test` at `699e2b6` on 2026-12-15. `dev`, `test`, and their `origin` refs are level. `beta` is at `5f4d750`, `main` at `f960c9c`.

Short names used below. **BT** = [`0-0-8-check-bucket-access-tag`](../0-0-8-check-bucket-access-tag/). **RL** = [`0-0-8-rate-limit-record-shared-across-tiers`](../0-0-8-rate-limit-record-shared-across-tiers/). **RA** = [`0-0-8-version-scoped-rollback-alarms`](../0-0-8-version-scoped-rollback-alarms/). **AD** = a spec's `AGENT-DEPLOY.md`, **V** = its `VERIFICATION.md`, **D** = `design.md`, **T** = `tasks.md`, **Rq** = `requirements.md`. "Owner" means the maintainer.

## 1. Summary

The request:

> Each of these files record methods used during previous task executions to ensure the agents can run tests, send traffic, and inspect logs against live resources autonomously without needing maintainer intervention. The process requires a preset list of commands, .env-test and .env-beta files file variables, and a list of approved commands for permissions.yml. I want this process to be standardized not only for this project, but other projects as well so it can be a reusable skill, power, or other method. [...] produce a workflow, skill, power, etc that can be exported and used in other projects to free up maintainer time during task execution when it is safe for an agent to send traffic to and inspect test and beta instances without affecting a prod instance.

Six specs in this repository grew the method step by step. Each run rewrote it: a new runbook in `/tmp` written by the agent, 30 to 55 new permission rules added by the owner, and 100 or more lines of authority and secret-handling requirements. The last run (RA) needed no approval prompts. The owner still had to install 54 rules before it, and answer a stop during it.

**Headline finding.** The permission rules stop prompts. They do not keep prod safe. The user file allows `source *`, `set *`, `python3 *`, `node -e *`, `curl *`, `git *`, and `aws cloudformation *` ([`~/.kiro/settings/permissions.yaml:11-135`](#34-permission-files-today)). Kiro does not read function bodies. In RA, three commands broke the shape rules and ran without a prompt ([RA V:247](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)). Nobody has checked what the stage AWS profiles are allowed to do ([RA AD:315, 324](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md)). The real safety boundary has to be the AWS identity and the git host. That is also where the current guidance points: OWASP LLM06 Excessive Agency, the OWASP Top 10 for Agentic Applications (ASI03, identity and privilege abuse), and the AWS Well-Architected Agentic AI Lens (AGENTSEC03).

**Recommended shape** (details in Section 6, open points in Section 10):

1. A committed **project manifest**. It lists stage names, branches, stage-file paths, variable names and their classes, local-gate packages, and caps. It holds no values.
2. A reviewed, versioned **`ad` executable**. It loads one stage file in a clean child process and runs named operations. This removes the `unset` line, the `. ./.env-*` part that the model judge refused, and the runbook the agent writes in every spec.
3. **Generated Kiro rules.** About ten rules per machine instead of about 40 per spec. A `PreToolUse` guard hook ships in the project's `.kiro/hooks/`.
4. **Per-stage agent IAM roles**, from a policy template, and a git-host rule that blocks pushes to `main`.
5. A **preflight** that refuses to start until rules, ignore status, credentials, and refs are right. A **Record template** and a **resume protocol**.
6. A **standard agent-run policy** that specs reference, so each spec writes only what differs from it.

The kit is packaged as an Agent Skill with `scripts/` and wrapped as a Kiro power so other projects can import it. Checks that belong to one spec become extension modules.

## 2. Assessment of the request

### 2.1 Requirements from the request (given)

| ID | Requirement | Verdict | Evidence |
|----|-------------|---------|----------|
| R1 | Standardize the method: preset commands, stage files, and approved permission rules | Clear and feasible | The three ADs share a core: BT AD:217-225, RL AD:24-43, RA AD:69-106 |
| R2 | Reusable in other projects. Exportable as a skill, power, or other method | Feasible, with limits | Kiro skills can bundle `scripts/` and powers can bundle skills (kiro.dev/docs/skills, /docs/powers/create). Permission rules **cannot** ship in a repo or a power: "A cloned repo cannot inject permission rules" (kiro.dev/docs/permissions). A person must install them. See Q3 and Q7 |
| R3 | Agents run tests, send traffic, and read logs on live test and beta without the maintainer | Feasible | RA ran with no prompt and no refusal ([RA V:45, 254](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)) |
| R4 | Only when safe, and never affecting prod | **Incomplete** | Prod is kept safe today by instructions and deny patterns only. The profiles were never checked ([RA AD:315, 324](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md)). In this project all stages, prod included, are in one AWS account ([BT V:16](../0-0-8-check-bucket-access-tag/VERIFICATION.md)). See Q5 and Q6 |
| R5 | Draw on industry standards | Clear | Section 4.2 maps the controls |
| R6 | Free up maintainer time during task execution | Clear. Needs a measure | Section 3.2 counts the owner's work per run. Proposed target: one setup per machine and project, then no stop during a run other than decisions declared before the run |
| R7 | Ask clarifying questions now | Clear | Section 10 |

### 2.2 Proposals from RA AD "Carrying this into a skill" (reviewed, not given)

| ID | Proposal | Verdict |
|----|----------|---------|
| P1 | Keep the shape contract, the `unset` line, and the command templates as the core | **Superseded if Q2 = A.** An `ad` executable that loads stage files in its own clean process makes the `unset` line and the sourcing templates unnecessary |
| P2 | Move spec-specific values (package list, message prefix, ride-along regex, logical IDs) into a config file | Agree. This becomes the manifest plus a per-spec run file (Section 6.4) |
| P3 | Rename `rl_` and `/tmp/rl0-0-8.*` to a neutral prefix | Agree. `ad`, with no version in any path |
| P4 | Bundle rules by capability (`core`, `aws-read-extra`, `drill`, `live-user`) | Agree as **modules**. See Q10 |
| P5 | Choose one dispatcher rule or one rule per function | Open. Q7. The answer depends on Q5 |
| P6 | Preflight that lists missing rules | Agree. Extended in Section 6.8 |
| P7 | Self-test of every function with fake values | Agree. Jest with a fake `aws` and `git` on `PATH` (Section 6.14) |
| P8 | `rl_probe` as a standard first step, with the IAM actions next to it | Agree. Extended with an IAM simulation that the forbidden writes are denied |
| P9 | Names check of both stage files | Agree. It moves into `ad preflight` |
| P10 | Resume protocol | Agree. Q9 |
| P11 | Starting-state check (branches level, ride-along clean) | Agree |
| P12 | Open: keep `approve-for-me`, runbook location, one source for the variable list | Q8. Location: Q4. One source: the manifest |

### 2.3 Needs runtime verification

| ID | What | How |
|----|------|-----|
| V1 | A `PreToolUse` hook in `.kiro/hooks/` receives the shell command text in the Kiro IDE, and exit code 2 blocks the call | The docs do not show the `tool_input` key for `execute_bash`, and the pages disagree on other exit codes (kiro.dev/docs/hooks/types, /docs/hooks/actions). Test with a hook that logs stdin to a file and blocks one harmless marker command |
| V2 | A rule such as `"<path>/ad *"` matches `<path>/ad test poll <id> 14`, and arguments with `:` or `/` do not break the match | One harmless call per form, with `approve-for-me` off for that session |
| V3 | What each stage profile may do: the read calls succeed, and the writes in Section 6.7 are `implicitDeny` or `explicitDeny` | `aws iam simulate-principal-policy` per profile. This is a read call, but it touches AWS, so the owner runs it or approves it |
| V4 | Which identity `git push origin` uses (CodeCommit credential helper and profile) | `git config --get-regexp credential` and the helper's profile. Read only |
| V5 | How long a Kiro MCP tool call may run (only if Q2 = B) | Kiro docs, then a test call |
| V6 | Whether the projects that should use the kit run on macOS (BSD `date`, `sed`) | Ask (Q1) |
| V7 | Why the IDE shell inherited `.env-beta` values ([BT PLAN:118](../0-0-8-check-bucket-access-tag/PLAN.md)) | `ad` cleans the environment either way. Find the cause so it does not recur in other projects |

### 2.4 Trade-offs the request makes

- **Autonomy against a person in the loop.** No prompts means no per-step review. The plan moves review earlier, to the manifest, the kit version, and the IAM policy, and keeps fixed stop points.
- **A general tool against the proven runs.** The proven contract is tied to Kiro and to Atlantis CodePipeline. More general means more abstraction and less proof. Q1.
- **One setup against per-spec flexibility.** A fixed operation catalog removes the owner's rule work in each spec. New kinds of checks then need a kit release or an extension module.

## 3. Current state

### 3.1 How the method grew

| Spec | What it added | What went wrong |
|------|---------------|-----------------|
| `0-0-8-pin-auth-page-cdn-script` | Agent-run read checks on `test` | The sandbox refused `git push`, so the owner pushed ([V:60, 100](../0-0-8-pin-auth-page-cdn-script/VERIFICATION.md)) |
| `0-0-8-revive-postdeploy-tests` | One `.env`, a runbook in `/tmp`, value scan and redaction, `poll_execution` ([D:637-655](../0-0-8-revive-postdeploy-tests/design.md)) | `None` line in CLI output |
| `0-0-8-prune-tests-and-ensure-automation` | `awsq` wrapper ([D:945-965](../0-0-8-prune-tests-and-ensure-automation/design.md)) | |
| BT | Two stage files, the clean-stage `unset` prefix, the scan gate bound to the staged tree, push to `beta`, rules in the **user** file | One model-judge refusal ([V:378-385](../0-0-8-check-bucket-access-tag/VERIFICATION.md)). Local gate covered one package, so the first build failed. Two corrective pushes. `/tmp` runbook lost |
| RL | The `rl_*` function contract, a Live check with Cognito test users and cleanup, the Run record in `.agent-run/` | A stage log line printed in the session ([V:235](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md)). Live check blocked by origin protection, so the owner fixed the custom domain ([V:166-180](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md)) |
| RA | A failing-deploy drill on `beta`, capped traffic, CloudWatch and CodeDeploy reads, 20 AWS-write denies, 18 lessons | Three shape slips ran without a prompt. Two mutations ran in parallel. One DF3 stop. A flaky test cost a corrective push ([V:111, 138, 247](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)) |
| `0-0-8-remove-read-lambda-permission` | No agent deploy, by decision ([PLAN:113](../0-0-8-remove-read-lambda-permission/PLAN.md)). Owner-run stage blocks that check themselves and print `STOP` on a wrong `STAGE_ID` ([V:252-271](../0-0-8-remove-read-lambda-permission/VERIFICATION.md)) | |

### 3.2 What the owner did in each run

| Run | Before the run | During the run | After the run |
|-----|----------------|----------------|---------------|
| BT | About 40 rules in the user file | Allowed a ride-along commit, allowed `build_failure *` after a refusal, tagged a bucket | Owner tasks, merge to `main` |
| RL | About 30 rules, advised `chmod 600` | Fixed the profile page's custom domain (a file the agent may not edit) | Browser check, owner tasks |
| RA | 54 allow and deny rules, levelled the refs (ST1) | Answered DF3 after a stop, asked for an issue to be filed | Owner tasks |

Most of the owner's time went to rules that are specific to one spec. Those rules are now in the user file, where they apply to every project. The remaining stops were real decisions (DF3), or failures outside the agent's authority (custom domain).

### 3.3 How Kiro decides (official docs, fetched 2026-12-15)

| Fact | Source |
|------|--------|
| Effects are `deny` > `ask` > `allow` > `evaluate`. No scope overrides another. The most restrictive effect wins | kiro.dev/docs/permissions |
| Shell globs: `*` only. A command is split at `;`, `&&`, `\|\|`, and `\|`, and each part is checked | same |
| Assignments, `export`, and `for` headers are separate parts with no default allow (IDE 1.7.2+). `FOO=1 cmd` stays one part. Commands Kiro cannot parse are blocked (IDE 1.4.51+) | same |
| `approve-for-me` sends parts that no rule matches to a classifier. It never overrides `deny` | same |
| Permission rules cannot be committed to a repository. Agents can never write `~/.kiro/settings/`, `.kiro/settings/`, or `~/.kiro/workspace-roots/`. Writes to `.kiro/hooks`, `.kiro/agents`, and `.kiro/powers` always ask | same |
| Sub-agent calls are checked against the parent policy and their own. The stricter one wins | kiro.dev/docs/custom-agents/subagents |
| `PreToolUse` can block with exit code 2. `PermissionRequest` (IDE 1.4.236+) can answer a prompt with allow or deny, but never overrides a `deny` | kiro.dev/docs/hooks, /docs/hooks/types |
| Powers follow the Agent Plugins format (`plugin.json`, `skills/`, steering, `mcp.json`). They install from a repository URL in the IDE. Power hooks run only in Kiro CLI 3.9+ | kiro.dev/docs/powers, /docs/powers/create |
| The IDE ignores a custom agent profile that has a `hooks` field | kiro.dev/docs/ide/whats-new-v1/agent-config |
| The sandbox (`~/.kiro/settings/sandbox.json`) is off here (`"enabled": false`) | `~/.kiro/settings/sandbox.json` |

### 3.4 Permission files today

- User file (`~/.kiro/settings/permissions.yaml`, 254 lines):
  - BT's spec rules, including this project's 14-name `unset` line (lines 190-245). These apply to every project on the machine.
  - Broad allows: `rm *` (22), `echo *` (41), `node -e *` (57), `node *` (67), `cat *` (78), `python3 *` (80), `git *` (90), `set *` (98), `read *` (102), `gh api *` (112), `curl *` (114), `aws cloudformation *` (115), `aws cloudfront *` (117), `env` (135), `source *` (11).
  - `policies: [approve-for-me]` (253-254).
- Workspace file (`~/.kiro/workspace-roots/7cfe3063d7236cf7/permissions.yaml`): about 120 entries. They include one-off shapes from earlier specs (a multi-line `bash -c '…'` at line 30, `for f in …` headers), `aws codepipeline *` (line 11), all `rl_*` rules, and the RA deny list.
- The `grep *.env-*` deny also blocks harmless names-only checks and searches for the text `.env-`. A sub-agent hit it in this review.

### 3.5 Pipeline facts the kit relies on

- Branch model `dev → test → beta → main` (AGENTS.md 4.1). `beta` is a PROD-type environment. A guard must test `STAGE_ID`, never `DeployEnvironment`.
- `buildspec.yml` builds `tests/repo-checks`, five Lambda packages, and three layers. PostDeploy runs `src/static`, `tests/postdeploy-verify`, and `tests/postdeploy`. A local gate must cover every package (lesson 6, [RA AD:25-48](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md)).
- Measured run times. On `test`, about 8 to 9 minutes ([RA V:87, 101](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md), [RL V:113](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md)). On `beta`, 37 to 39 minutes, because of the gradual shift ([RL V:206](../0-0-8-rate-limit-record-shared-across-tiers/VERIFICATION.md), [RA V:142](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)).
- `origin` is CodeCommit (`git-codecommit.us-east-2`). `github` is a separate remote that agents must not touch.
- The 14 stage variable names are listed in the `unset` line ([RL AD:31](../0-0-8-rate-limit-record-shared-across-tiers/AGENT-DEPLOY.md)). Three are secrets or personal data (`TEST_MCP_API_KEY`, `BETA_MCP_API_KEY`, `AGENT_TEST_EMAIL`). The rest are identifiers. Each run treated every value as secret.
- `.env-test`, `.env-beta`, and `.agent-run/` are ignored only by the catch-all `.*` rule (`.gitignore:2`). Other Atlantis projects may not have that rule.

## 4. Review

### 4.1 Architecture

The application is serverless and event-driven. It deploys only through the Atlantis CodePipeline on each branch (AGENTS.md 1, 4.2). The kit is developer tooling that runs on the maintainer's machine. It deploys nothing to AWS, so it fits the guardrails: no change to platform templates, no shared infrastructure, deployment through git pushes only. The one AWS-side item, the per-stage agent role, is an identity the organization owns. The kit provides a policy template, and an administrator deploys it the way the organization already deploys roles (Q5).

**Where the operations run.**

| Option | Fit | Main cost |
|--------|-----|-----------|
| **A. Reviewed `ad` executable plus generated rules and a hook** | Fits. It is the proven model with the weak points removed: the library is versioned instead of agent-written, stage values live in a child process instead of the agent's shell, and there is one command form | Kiro-specific rules and hook. Shell code needs care with portability |
| B. Local MCP server with typed tools (`pipeline_poll`, `build_lines`, …) | Fits, and is what AWS recommends for agent access ([AWS Security Blog](https://aws.amazon.com/blogs/security/secure-ai-agent-access-patterns-to-aws-resources-using-model-context-protocol/)). Arguments get JSON-schema checks, there is one rule per tool, values never reach the shell, and it works in any MCP client | Large effort (a new server and its tests). Polls of 15 minutes or more may hit tool-call timeouts (V5). The agent still uses the shell for `git` |
| C. Keep agent-written runbooks and add templates | Does not fit R6. The owner still adds rules each spec, and lesson 18 stays open | None now. The cost recurs every spec |

Recommendation: A now, with B as a spin-off to evaluate (Q2). The `ad` operation names and arguments can map one-to-one to MCP tools later.

**Kit components.**

| Component | Fit | Note |
|-----------|-----|------|
| Project manifest (committed, no values) | Fits | One source for variable names, the hook's rules, the scan, and the generated rule snippet |
| `ad` executable (versioned, in the skill's `scripts/`) | Fits | Replaces runbooks in `/tmp` |
| Per-run state in `.agent-run/<run-id>/` (git-ignored, `0700`) | Fits | RL already uses `.agent-run/` ([RL Rq:310](../0-0-8-rate-limit-record-shared-across-tiers/requirements.md)) |
| `PreToolUse` guard hook in `.kiro/hooks/` | Fits (V1) | Committable, deterministic, works in the IDE. Power-shipped hooks are CLI only |
| Per-stage agent IAM role template | Fits with changes | Owned by the organization, not by this application stack |
| Git-host branch protection | Fits | CodeCommit `codecommit:References` ([AWS docs](https://docs.aws.amazon.com/codecommit/latest/userguide/how-to-conditional-branch.html)). GitHub rulesets for GitHub-sourced projects |
| Standard agent-run policy document | Fits | Replaces requirement blocks that each spec rewrote (BT Rq19-22, RL Rq12-17, RA Rq7-8) |

### 4.2 Security

**Threats and controls, strongest layer first.** OWASP's three root causes of excessive agency are too much functionality, too many permissions, and too much autonomy ([OWASP LLM06:2025](https://owasp.org/www-project-top-10-for-large-language-model-applications/2_0_vulns/LLM06_ExcessiveAgency.html)). Each row below closes one of them at the layer that cannot be talked around.

| Threat | Today | Proposed control (layer) |
|--------|-------|--------------------------|
| A change reaches prod (ASI03 identity and privilege abuse) | Instructions and deny patterns. Profiles unchecked. One account for all stages | **IAM**: per-stage role. Allows read calls only on test or beta resources by the `Prefix-ProjectId-StageId-*` naming. Explicit deny on writes and on `*-prod-*` resources. Preflight runs an IAM simulation and refuses to start if a forbidden write is allowed (Q5) |
| Push to `main`, force push, history rewrite | Kiro deny patterns, which BT and RL found gaps in (`+branch`, `HEAD:refs/heads/main`) | **Git host**: IAM deny on `GitPush` for `refs/heads/main` with the documented `Null` condition. Kiro denies stay as a second layer (Q6) |
| A stage value leaks into the session, a file, or a commit | Values loaded into the agent's shell. Masking. Two-pass scan | **Process**: `ad` loads values in a child process started with a cleaned environment, and prints only allowlisted fields. The scan stays as the commit gate. The session log keeps anything printed, so prevention matters more than redaction (RL V:235) |
| Instructions injected through build logs, HTTP bodies, or issue text (ASI01 goal hijack) | Allowlisted log lines | Keep the line allowlist. Never print raw bodies. The skill tells the agent to treat output as data. A stop on any line outside the allowlist that looks like an instruction is not worth its false positives |
| Unplanned traffic or cost (ASI02 tool misuse) | `rl_discover` caps, by instruction | `ad request` is the only traffic path. HTTPS only, a per-stage hourly cap from the manifest, and a request log. The hook blocks raw `curl` to stage hosts if the manifest lists them (V1) |
| Code the agent wrote in a runbook does something unexpected (ASI05) | Agent writes all bodies each spec ([RA AD:324](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md)) | Reviewed, versioned library with a checksum check at load. Spec extensions are separate files the owner can review before the run |
| Approval fatigue and judge inconsistency (ASI09) | 54 rules per run, and the classifier judges the rest | About ten generated rules, plus the deterministic hook (Q7, Q8) |
| Two agents or two calls at once on one stage | Lesson 18, by instruction | A per-stage lock file in `.agent-run/`, so `ad` refuses a second mutating call while one holds the lock |

[AWS Well-Architected Agentic AI Lens AGENTSEC03-BP02](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec03-bp02.html) asks for agent identities separate from human ones. [BP03](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec03-bp03.html) asks for least privilege at each identity layer. Today the agent uses the owner's profiles. With a dedicated role that has a session name such as `agent-<run-id>`, every agent call shows in CloudTrail under that name, which gives an audit trail (NIST SP 800-53 AU-2 and AU-12).

**Fail closed.** `ad` refuses to run when any of these is true:
- a manifest variable is empty;
- `STAGE_ID` is not on the manifest's allowlist;
- the other stage's secret is present;
- the stage file is not git-ignored, or not mode `0600`;
- the library checksum differs;
- an argument fails its pattern.

**Secrets in the manifest.** The manifest holds names and classes only (`secret`, `pii`, `identifier`). Keeping the files `0600` and git-ignored stays the owner's job, and preflight checks both.

**Residual risk.** The agent can still run `echo "$X"` after sourcing a file by hand, because `source *` is allowed in the user file. The hook can deny sourcing a stage file directly (`. ./.env-*`, `source *.env-*`) once `ad` does all loading. Tightening the broad allows is a spin-off owner task (Q14, S2).

### 4.3 Software engineering

- **A stable contract.** Operation names and arguments are the public API, versioned with semver. A rename is a major version. Bodies can change in a patch.
- **One source.** The manifest generates the rule snippet, the hook's tables, the scan's variable list, and the docs table. This answers P12's third question.
- **Lessons become code** (from [RA AD:25-48](../0-0-8-version-scoped-rollback-alarms/AGENT-DEPLOY.md)):
  - lesson 5: `--no-paginate` for single-value queries;
  - lesson 6: the local gate covers every manifest package, with TEST and PROD;
  - lesson 7: allowlist the lines, mask, skip `VERIFY_REPORT`;
  - lesson 10: compare times as epoch;
  - lesson 13: carried values go to state;
  - lesson 15: skip echoed buildspec text;
  - lesson 17: prove the answering version with metrics.
  - Lessons 8, 14, and 16 are specific to this project and go in its manifest (known flaky tests, with seeds).
- **Testing.** Jest, as the workspace rule requires. The tests run `ad` through `execFile` against a temporary repository, with fake `aws`, `git`, and `curl` on `PATH` that record their arguments and return fixtures. Every spawn gets a timeout, property tests get few runs, and no test calls `npm test`. Run `shellcheck` when it is installed. The kit's tests ship with it, so a project that imports it can run them.
- **Portability.** RA uses GNU `date -d`. If macOS projects are in scope (V6), use `date -u -d` with a `gdate` fallback, or move time handling into Node, which every Atlantis project already has.
- **Language.** Bash for `ad` keeps zero dependencies. Logic that would need `jq` acrobatics (redaction, JSON fields) goes into one Node helper with no npm dependencies, as RL's `rl-node.mjs` did.
- **Spec workflow fit.** Today each spec repeats the authority and secret requirements, a runbook design, and an AGENT-DEPLOY addendum (about 400 to 700 lines per spec). With the kit, a spec's design names the kit version, the stages, the manifest modules it needs, its caps, and only its extra checks (Q12).
- **Docs to keep in sync.** The skill's SKILL.md and references, `.kiro/skills/README.md` (the Contents table), `docs/developer/` (a new page on agent-run deploys), and CHANGELOG.md under v0.0.8. The changelog convention gives tooling an entry when contributors need to know about it (`changelog-convention-application.md:117`).

### 4.4 Cloud engineering

**IAM actions the core and modules need, all read.** This is the union of BT Rq19.3, RL Rq12.3, and RA Rq7.3.

| Module | Actions |
|--------|---------|
| core | `codepipeline:ListPipelineExecutions`, `GetPipelineExecution`, `ListActionExecutions`; `codebuild:BatchGetBuilds`; `logs:FilterLogEvents`, `DescribeLogStreams`; `cloudformation:DescribeStacks`, `DescribeStackResource(s)`, `DescribeStackEvents`; `sts:GetCallerIdentity` |
| aws-read-extra | `cloudwatch:DescribeAlarms`, `DescribeAlarmHistory`, `GetMetricStatistics`; `codedeploy:GetDeploymentGroup`, `ListDeployments`, `GetDeployment`; `lambda:GetFunctionConfiguration` |
| preflight | `iam:SimulatePrincipalPolicy` on the agent's own role only |
| live-user (opt-in) | The Cognito admin calls and DynamoDB conditional writes in RL Rq12.4-12.5. These are writes and need their own role or statement, on test only |

- **Scope by name.** The Atlantis convention `Prefix-ProjectId-StageId-*` (AGENTS.md 3.2) lets resources be scoped per stage: stacks, pipelines, log groups, and build projects. Some read actions may not support resource-level scoping (for example `cloudwatch:DescribeAlarms`). Check each one against the Service Authorization Reference before writing the template. Where an action needs `*`, it is read-only, and the template says so.
- **Prod in the same account.** Explicit `Deny` on `*` for write actions, plus a `Deny` on reads of `arn:…:*-${ProjectId}-prod-*`. Separate prod accounts are the stronger pattern ([AWS SRA account boundaries](https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture-generative-ai/account-and-trust-boundaries.html)). They are an organization decision and out of scope here.
- **Git push identity.** The CodeCommit HTTPS helper signs with a profile (V4). The branch deny goes on that identity. If the agent pushes with the owner's own git credential, the branch deny must not lock the owner out of `main`. The usual fix is a separate agent git profile (Q6).
- **Polling.** One `ListPipelineExecutions` call per minute per stage is far below API limits. `beta` runs take about 40 minutes, so `ad poll` keeps the 14-poll limit per call that RA used (tool timeout 960000 ms).
- **Notifications.** Drills and alarms send email to the stage's alarm address (RA Rq7.6). The drill module states this, and preflight prints it.
- **Cost.** The kit creates no resources. Live-user checks create Cognito users and DynamoDB items that cleanup removes. Leftovers become owner tasks (RL Rq15).

## 5. Gaps and observations

- **No `SPEC.md`.** This plan quotes the request. If you want a source-of-truth file, add `SPEC.md` here. The plan does not create one.
- **Profiles never verified** (V3). Until they are, "never affects prod" rests on instructions.
- **Stale and cross-project rules.** BT's rules and this project's `unset` line sit in the user file (Section 3.4), so they apply to every project. The kit's migration removes them (S2).
- **Session transcripts** in `~/.kiro/sessions/` keep anything an agent printed, including RL's leaked line. Redaction cannot fix this afterwards, so the kit has to prevent the print.
- **`.kiro/skills/README.md` publishing.** Atlantis agent assets carry single-file skills only. A skill with `scripts/` "will force the archive option in WS5a". Publishing through the Atlantis MCP server is blocked until that work exists (S3).
- **`test-requirements.md` suggests `git stash`** (`:113-120`), which every agent-run spec forbids. The kit's policy says no stash, and the steering conflict is a note (S5).
- **Two known flaky tests** (lessons 8 and 16) cost a corrective push in RA. They go in the manifest's known-flake list with seeds, and the owner task to fix them stays open (RA V:258).
- **Starting branch.** RA started on `beta` ([RA V:241](../0-0-8-version-scoped-rollback-alarms/VERIFICATION.md)). This review started on `test`. Preflight checks out nothing. It reports the branch and stops if it is not `dev`.

## 6. Proposed approach

Working name: **`agent-deploy`** (the operation prefix is `ad`). Parts marked "pending Q#" depend on an answer.

### 6.1 Components

```text
agent-deploy/                      (pending Q3, Q4 for the outer wrapper)
  plugin.json                      Kiro power wrapper (Agent Plugins format)
  skills/agent-deploy/
    SKILL.md                       When to use, the run lifecycle, stop rules, record rules
    scripts/ad                     The executable (bash); dispatches to modules
    scripts/ad-node.mjs            Redaction, JSON, and time helpers (no npm dependencies)
    scripts/modules/core.sh        Stage loading, scan, commit gate, pipeline, build, stack, logs
    scripts/modules/aws-read-extra.sh
    scripts/modules/traffic.sh     Capped HTTPS requests and the request log
    scripts/modules/live-user.sh   Opt-in (pending Q10)
    scripts/hooks/pretooluse-guard.mjs
    references/manifest.schema.json
    references/agent-run-policy.md Standard authority and secret rules that specs cite
    references/record-template.md  VERIFICATION.md sections for a run
    references/iam-agent-role.json Policy template with placeholders
    references/lessons.md          The lessons, with the code that now handles each
    references/rules-snippet.md    How to install the generated permission rules
    tests/                         Jest suite with fake aws, git, and curl
  skills/agent-deploy-setup/SKILL.md  Writes the manifest, runs preflight, prints the rules
```

A project gets:
- `.kiro/agent-deploy.json`: the manifest, committed, no values.
- `.kiro/hooks/agent-deploy-guard.json`: committed.
- `.agent-run/`: git-ignored run state.

### 6.2 Command contract

| Kind | Form | Notes |
|------|------|-------|
| Stage operation | `<ad-path> test <op> [args]`, `<ad-path> beta <op> [args]` | `ad` starts a child process with a cleaned environment (`env -i` plus `PATH` and `HOME`), loads exactly one stage file, checks `STAGE_ID` against the manifest, and runs the operation. No `unset`, no `set -a`, no sourcing in the agent's command |
| Local operation | `<ad-path> local <op> [args]` | Runs with every manifest variable removed from the environment. Covers the gate, the scan, refs, and ride-along |
| Commit | `git add -- <paths>`, then `<ad-path> local commit <msg-file>` | `commit` scans the staged diff and the message against each stage's values in separate child processes. It commits with `git commit -F` only if every scan is clean, then prints the SHA. This replaces the four-command sequence |
| Push | plain `git push origin dev`, `git push origin dev:test`, `git push origin <sha>:refs/heads/beta` | Kept visible so the Kiro deny rules and the hook see them. `ad <stage> prepush <ref>` runs the idle, fetch, ancestor, and ride-along checks first |
| Everything else | plain read commands (`git log`, `git status`, `ls`) | No stage file |

Rules for every command: one tool call per mutating command, never two in one block (lesson 18). A refused or prompting command stops the run. The agent records it and does not rewrite it (lesson 12).

### 6.3 Operation catalog (core)

| Operation | Replaces | Prints |
|-----------|----------|--------|
| `local preflight` | names check, tool check, starting state, rule check | One `ok`, `WARN`, or `STOP` line per check (Section 6.8) |
| `local selftest` | none | Each operation run against the fakes |
| `local gate <package\|all> <TEST\|PROD>` | `rl_local_gate` | Lint and Jest summary lines, process counts. A known flake re-runs once alone |
| `local commit <msg-file>` | `rl_scan` ×2, `rl_hash_ok`, `git commit` | `scan ok <stage>` per stage, then the commit SHA, or `MATCH <name> in <file>` |
| `local ride-along <base> <head>` | `rl_ride_along` | `ride-along ok` or `STOP: <path>` |
| `local refs` | `rl_beta_refs`, starting state | Branch positions and `level` or `STOP` |
| `<stage> probe` | `rl_probe` | One line per read action, plus the IAM simulation result for each forbidden write |
| `<stage> prepush <ref>` | idle, ancestor, ride-along | `prepush ok` or `STOP: …` |
| `<stage> exec-for-sha <sha>` | `rl_exec_for_sha` | Execution ID, also written to state |
| `<stage> poll <exec-id> <polls>` | `rl_poll` | One status per poll |
| `<stage> actions <exec-id>` | `rl_actions` | Stage, action, status, times |
| `<stage> build-lines <exec-id> <action>` | `rl_build_lines` | Allowlisted, masked lines |
| `<stage> build-failure <exec-id> <action>` | `rl_build_failure` | Failure context with echoed buildspec text removed |
| `<stage> stack-status` | `rl_stack_status` | `StackStatus` |
| `<stage> log-scan <logical-id> <start> [end] <pattern-set>` | `rl_log_scan`, `logs_check` | Counts, then masked lines only when the count is not zero. Patterns come from the manifest |
| `<stage> request <purpose> <path-id>` | `rl_discover` | `<utc> <stage> <purpose> http=<n> curl_exit=<n>`. HTTPS only, capped per hour, requests come from the manifest's request list |
| `<stage> alarms [<sha>]` | `rl_alarm_states`, `beta_extras` | `<logical id> <state>` |

Module operations (`aws-read-extra`, `live-user`, drill helpers) follow the same rules. Spec extensions live in `.agent-run/ext/<spec>.sh`, are called as `<ad-path> <stage> x <op>`, and the owner reviews them before the run (pending Q7, Q12).

### 6.4 Manifest (example for this repository)

```json
{
  "kit": "agent-deploy@1",
  "stages": {
    "test": { "branch": "test", "file": ".env-test", "stageIdPattern": "^test$", "type": "TEST" },
    "beta": { "branch": "beta", "file": ".env-beta", "stageIdPattern": "^beta$", "type": "PROD" }
  },
  "forbiddenStageIds": ["^p"],
  "devBranch": "dev",
  "remotes": { "push": "origin", "neverTouch": ["github"] },
  "variables": {
    "PREFIX": "identifier", "PROJECT_ID": "identifier", "STAGE_ID": "identifier",
    "REGION": "identifier", "PROFILE": "identifier", "PIPELINE_ARN": "identifier",
    "APPLICATION_STACK_NAME": "identifier", "NETWORK_STACK_NAME": "identifier",
    "CLOUDFRONT_DIST_ARN": "identifier", "CLOUDFRONT_DOMAIN": "identifier",
    "MCP_ENDPOINT": "identifier",
    "TEST_MCP_API_KEY": { "class": "secret", "stages": ["test"] },
    "BETA_MCP_API_KEY": { "class": "secret", "stages": ["beta"] },
    "AGENT_TEST_EMAIL": { "class": "pii", "stages": ["test"] }
  },
  "gate": { "packages": ["tests/repo-checks", "src/lambda/auth-function", "…"], "environments": ["TEST", "PROD"] },
  "knownFlakes": [{ "file": "read-function/tests/unit/utils/naming-validation-property.test.js", "seed": -1585084864 }],
  "caps": { "requestsPerStageHour": 45, "correctivePushes": 3 },
  "requests": { "discover": { "var": "MCP_ENDPOINT", "method": "POST", "body": "fixtures/discover.json" } },
  "modules": ["core", "aws-read-extra", "traffic"]
}
```

Each spec adds a small run file, `.kiro/specs/<spec>/agent-run.json`. It holds the commit prefix, the ride-along allowlist, extra modules, extra caps, and its extension file. It holds no values.

### 6.5 Permission rules (generated, installed once by a person)

`<ad-path> local rules` prints the snippet, and `preflight` checks that it is installed. The draft allow list:

- `"<ad-path> local *"`, `"<ad-path> test *"`, `"<ad-path> beta *"` (pending Q7)
- `git push origin dev`, `git push origin dev:test`, `git push origin *:refs/heads/beta` (narrower than today's `git *`)

The deny list:
- the BT, RL, and RA git denies (main, force, `+`, mirror, delete, all, rebase, amend, reset);
- direct sourcing or reading of stage files (`. ./.env-*`, `source *.env-*`, `cat`, `head`, `tail`, `sed`, `awk`, `cut`, `sort`, `diff` on `*.env-*`);
- `env`, `printenv`;
- the RA AWS-write list.

The rules go in the **workspace** file for each project, not the user file, so they never leak across projects.

### 6.6 Guard hook (`PreToolUse`, matcher `shell`, pending V1)

The hook reads the manifest and blocks with exit code 2 and a reason when a command does any of these:
- sources or reads a stage file directly;
- names a profile or stage ID that is not on the manifest's allowlist;
- pushes to anything other than the three allowed refspecs;
- uses `--profile` together with an AWS write verb;
- sends `curl` to a host built from a manifest variable.

It allows everything else and leaves approval to the rules. The hook is deterministic and committed. It works in the IDE and does not depend on the classifier.

### 6.7 AWS and git setup, done once by the organization (pending Q5, Q6)

- `references/iam-agent-role.json` holds a policy template with `Prefix`, `ProjectId`, `StageId`, and `AccountId` placeholders. It has the module statements from Section 4.4, an explicit deny on write verbs, and a deny on `*-prod-*` resources. Stage files then name the agent profile (for example `PROFILE=<prefix>-<project>-test-agent`).
- For a CodeCommit origin, a `GitPush` deny on `refs/heads/main` for the agent's git identity, with the `Null` condition from the AWS example. For a GitHub origin, a ruleset that limits pushes to `main` to the owner.

### 6.8 Preflight (`ad local preflight`)

These checks run in order. Any `STOP` ends the run before a stage is touched.

1. Kit checksum, kit version against the manifest, tool versions (`aws`, `node`, `git`, `jq`, `curl`, `timeout`), and the Kiro version when it can be read.
2. Stage files: present, git-ignored (`git check-ignore`), mode `0600`. Variable names match the manifest for each stage, by name only. No stage-only secret appears in the other stage's file.
3. The agent's shell holds no manifest variable (V7).
4. Rules: the generated snippet is present in the workspace permission file (read only). Missing lines are printed.
5. Hook installed and enabled.
6. Refs: current branch is `dev`. Positions of `dev`, `test`, `beta`, and `main` and their `origin` refs. Ride-along state for the next promotion (P11). Clean index.
7. Per stage: `probe` (read calls succeed, forbidden writes are denied by simulation), caller identity is not the prod identity, and pipeline idle state.
8. A summary for the Record, with no values.

### 6.9 Run lifecycle (in SKILL.md)

1. Preflight.
2. Local gate (all packages, TEST and PROD).
3. Commit.
4. `prepush`, push `dev` and `dev:test`.
5. `exec-for-sha`, `poll`, `actions`, `build-lines`.
6. Spec checks on `test`.
7. Test gate.
8. `prepush beta` with the verified SHA.
9. Push to `beta`, then poll and run the checks.
10. Write the Record and the owner tasks.

Corrective pushes are capped by the manifest. Stops follow one table. Decisions that may stop the run must be declared before it starts, in the spec's run file, as DF items with defaults (from RA ST1, DF1, and DF3).

### 6.10 Record

`references/record-template.md` gives each `VERIFICATION.md` the same sections:
- Summary, with kit version, run ID, and `<run-state>` path
- Preflight
- Local gate
- One table per stage: SHA, execution ID, times in UTC, statuses, counts
- Carried values
- Requests
- Deviations, each with the exact refused text
- Owner tasks

Names appear as expressions, account IDs as `<account-id>`, and test users as "agent user N". Times are in UTC only (RA V:87 gave away the local offset).

### 6.11 Modules and extensions

`core`, `traffic`, and `aws-read-extra` cover BT, RL (except the Live check), and RA (except the drill). `live-user` takes RL's generic parts: the Run record, the Guard pattern, address naming, the confirmations before cleanup, and the per-check request cap. The Cognito steps stay project-specific behind a small adapter. The drill stays a per-spec extension that uses `traffic` and `aws-read-extra` (pending Q10).

### 6.12 Packaging and export (pending Q3, Q4)

Write the kit in this repository first, under the path Q4 picks, with its Jest suite in the Build stage like `tests/repo-checks`. Publish it as a power repository that the Kiro IDE can import by URL. The skills inside follow the Agent Skills format ([agentskills.io/specification](https://agentskills.io/specification)), so other tools can read SKILL.md even without the Kiro rules and hook.

### 6.13 Migration in this repository

1. Write the manifest.
2. Install the generated rules in the workspace file, and remove the BT, RL, and RA spec rules from both files, which is an owner task.
3. Run a read-only pilot on `test` and `beta` (Q13).
4. Record the outcome in this spec's `VERIFICATION.md`.
5. Mark the three AGENT-DEPLOY.md files historical. Do not rewrite them.

### 6.14 Tests

- Unit tests per operation, with fake binaries: argument validation, output allowlists, masking, `STOP` paths, and the lock.
- Property tests with few runs:
  - no manifest value ever reaches stdout or stderr for random values;
  - the scan finds every planted value;
  - arguments with shell metacharacters are refused.
- Hook tests: allowed and blocked command samples.
- Manifest schema test, and a rule-snippet test that the generated rules match the operation list.

### Resources

| Resource | Origin | Fit | Alternative considered |
|----------|--------|-----|------------------------|
| `ad` executable and modules | Recommended | Fits | Local MCP server (Q2 B, spin-off S1). Agent-written runbooks (status quo) |
| Project manifest | Recommended (P2) | Fits | Values and names in each spec's design |
| `.kiro/hooks` guard | Recommended | Fits (V1) | `PermissionRequest` auto-approver. Classifier only |
| Workspace permission rules | Request | Fits | User-file rules (today, which leak across projects) |
| Per-stage agent IAM role | Recommended | Fits with changes (organization-owned) | Owner profiles (today) |
| CodeCommit `GitPush` branch deny | Recommended | Fits | Kiro deny patterns only |
| Kiro power and Agent Skill | Request | Fits | Single skill copied per project. User-global skill |
| `.agent-run/` state | Existing (RL) | Fits | `/tmp` runbook directory |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Lock file per stage in `.agent-run/` | Include | Closes lesson 18 for mutating calls | S | Low |
| Hook denies direct stage-file sourcing | Include | Removes the residual `source *` path once `ad` loads the files | S | Low |
| Narrow the push allows to three refspecs | Include | Today `git *` is allowed | S | Low |
| S1. Evaluate a local MCP server with the same operation catalog | Spin off | Stronger isolation, works in any client. Large effort | L | Medium |
| S2. Tighten the user permission file: move or remove spec rules, review `source *`, `set *`, `read *`, `curl *`, `node -e *`, `aws cloudformation *`, `env`, and the one-off `bash -c` and `for` rules | Spin off (owner task) | Agents cannot edit these files | S | Low |
| S3. Multi-file skill support in Atlantis agent assets (WS5a archive option) | Spin off | Needed before the kit can be published through the Atlantis MCP server | M | Medium |
| S4. Fix the two known flaky tests | Spin off (exists as an owner task, RA V:258) | Each one costs a corrective push | S | Low |
| S5. Align `test-requirements.md` with the no-stash rule | Note | Steering conflict | S | Low |
| Root cause of inherited stage values in the IDE shell (V7) | Note | `ad` makes it harmless here, but other projects should know | S | Low |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| The hook gets the wrong input in the IDE, or does not block (V1) | Verify before the hook is relied on. Until then the rules and IAM are the layers. Preflight reports the hook as unproven |
| A single `ad *` rule allows any operation, including module writes | Write operations only exist in opt-in modules that the manifest enables, and IAM denies writes the role lacks. Per-operation rules stay available (Q7 B) |
| The organization cannot create agent roles soon | Preflight runs in "owner profile" mode with a `WARN`. Q5 B decides whether that mode may push |
| Kit bugs break every project at once | Semver, the manifest pins a major version, a checksum check, a self-test before every run, and tests in CI |
| Kiro changes how it parses or matches commands | One command form, rules generated, and preflight re-checks the rules. Record the Kiro version in each run |
| Lessons specific to one project leak into the generic kit | Known flakes, request bodies, log patterns, and logical IDs live in the manifest, never in module code |
| A spec needs a new kind of check mid-run | Extension file, reviewed by the owner. If not ready, the step becomes an owner task |
| The kit stays Kiro-only in practice | The core ships as a standard Agent Skill. Only the rules and the hook are Kiro-specific |

## 9. Locked decisions

| # | Decision | Source | Rationale |
|---|----------|--------|-----------|
| 1 | The method becomes a reusable artifact that can be exported to other projects | Request | R1, R2 |
| 2 | Agents act on `test` and `beta` only. Prod is never touched, read or written | Request; BT Rq19.2, RL Rq12.7, RA Rq7.4 | R4 |
| 3 | During task execution, the agent needs no maintainer action except stops declared before the run | Request | R3, R6 |
| 4 | Branch order `dev → test → beta`. No `main`, no `github` remote, no force push, rebase, amend, or reset | AGENTS.md 4.1; BT Rq19.1-19.2 | Platform model |
| 5 | Stage values are never printed, written to the Record, or committed. Commits pass a scan against every stage's values | BT Rq20-21, RL Rq13, RA Rq8 | Carried forward |
| 6 | A refused or prompting command stops the run. It is recorded as given, not rewritten | RA lesson 12 | Carried forward |
| 7 | Rules are installed by a person. The kit only prints and checks them | kiro.dev/docs/permissions | Agents cannot write permission files |
| 8 | New tests are Jest, run through the binary under `timeout` | Workspace test rules | Carried forward |

## 10. Open questions and recommendations

### Q1. Which projects and tools should the kit target?
**Why it matters:** this sets how general the core is (R2), whether macOS matters (V6), and whether pipeline operations assume CodePipeline.
**Options:**
- **A. Atlantis projects (CodePipeline, CodeBuild, CloudFormation) in Kiro IDE and CLI.** Keep the core (stage loading, scan, record) free of Atlantis assumptions so it can be split out later. Linux and macOS.
- **B. Any AWS project with any CI** (GitHub Actions, GitLab). Pipeline operations become adapters.
- **C. A, plus first-class support for other agent tools** (rule and hook adapters for each).
- **D. Other**: describe.

**Recommendation:** A. Every run so far is Atlantis on CodePipeline. Your other workspaces are likely Atlantis projects too. A keeps the proven path and does not rule out B later.
**Answer:** _pending_

### Q2. Where should the operations run?
**Why it matters:** this decides how values are isolated, how many rules there are, and the effort (Section 4.1).
**Options:**
- **A. A reviewed, versioned `ad` executable** that loads each stage file in a clean child process, plus generated rules and the hook.
- **B. A local MCP server** with typed tools, one Kiro rule per tool.
- **C. Keep agent-written runbooks**, with templates and a checklist.
- **D. Other**: describe.

**Recommendation:** A. It removes the `unset` line, the sourcing that the classifier refused, and the runbook written each spec, at moderate effort, and it builds on three proven runs. Record B as spin-off S1.
**Answer:** _pending_

### Q3. What form should the exported package take?
**Why it matters:** this decides how other projects install the kit and which Kiro features they get.
**Options:**
- **A. A Kiro power (`plugin.json`) containing two Agent Skills** (`agent-deploy`, `agent-deploy-setup`) with `scripts/` and `references/`. The guard hook is installed into each project's `.kiro/hooks/` by the setup skill, because power hooks run only in Kiro CLI 3.9+.
- **B. One skill folder** that each project copies into `.kiro/skills/`.
- **C. A user-global skill** in `~/.kiro/skills/` only.
- **D. Other**: describe.

**Recommendation:** A. A power imports by URL in the IDE and can be updated as one unit. The skills inside stay standard, so B is still possible.
**Answer:** _pending_

### Q4. Where should the source live while it is built?
**Why it matters:** this sets where tests run, which CHANGELOG records it, and the paths the rules name.
**Options:**
- **A. In this repository** under `.kiro/skills/agent-deploy/` (and `agent-deploy-setup/`), tested in the Build stage next to `tests/repo-checks`. Copy it to a power repository once a pilot passes.
- **B. A new repository now** (for example under 63Klabs), with this repository as the first consumer.
- **C. Inside the shared `atlantis-with-kiro-ai` repository**, which `.kiro/skills/README.md` names as the source of the synced skills.
- **D. Other**: describe.

**Recommendation:** A. The pilot (Q13) needs this repository's stages, and `.kiro/skills/` is already the staging area for skills that get published. The rule paths change once, at export.
**Answer:** _pending_

### Q5. Which AWS identity should agents use?
**Why it matters:** this is the actual prod boundary (R4, Section 4.2).
**Options:**
- **A. Required: dedicated per-stage agent roles** from the kit's policy template. Read-only, scoped by name, explicit deny on writes and on prod. Preflight refuses to run unless the simulation shows the writes denied.
- **B. Recommended but not required.** Owner profiles may be used with a `WARN`, but only for read-only runs. Pushes need A.
- **C. Owner profiles, as today.**
- **D. Other**: describe.

**Recommendation:** A for unattended runs. B as a short transition, so the pilot can start before the roles exist. A push only deploys through the pipeline, but the reads and requests then come from an identity that also has prod access.
**Answer:** _pending_

### Q6. How should pushes to `main` be blocked?
**Why it matters:** decision 4 holds today only through Kiro patterns, and BT and RL found gaps in them.
**Options:**
- **A. On the git host**: a CodeCommit `GitPush` deny on `refs/heads/main` for a separate agent git identity (or a GitHub ruleset), with the Kiro denies kept as a second layer.
- **B. Kiro deny rules and the hook only.**
- **C. Other**: describe.

**Recommendation:** A. It cannot be bypassed by command shape. A separate agent git identity keeps your own pushes to `main` working (V4).
**Answer:** _pending_

### Q7. How should Kiro rules cover the operations?
**Why it matters:** the rule count drives the owner's setup work. This is P5 (depends on Q2 and Q5).
**Options:**
- **A. Three rules** (`<ad-path> local *`, `test *`, `beta *`) plus the hook. New operations need a kit release, not a rule change.
- **B. One generated rule per operation**, so a new operation needs a person to add a rule.
- **C. A `PermissionRequest` hook** that approves commands matching the contract and denies the rest, with no allow rules for `ad`.
- **D. Other**: describe.

**Recommendation:** A if Q5 is A, because IAM then bounds what any operation can do, and the kit is reviewed code. B if Q5 is B or C, so new operations stay visible. C is newer and less documented in the IDE.
**Answer:** _pending_

### Q8. Should `approve-for-me` stay on?
**Why it matters:** with it on, commands that match no rule may run without a prompt (RA V:247). With it off, they prompt, and the run stops on them.
**Options:**
- **A. Keep it on.** Rely on deny rules, the hook, and IAM. The classifier no longer sees `. ./.env-*`, which caused its refusals.
- **B. Turn it off in the workspace while an agent run is active**, and on again afterwards.
- **C. Turn it off for good** in this workspace.
- **D. Other**: describe.

**Recommendation:** A. Turning it off slows all other work in the workspace, and the deterministic layers now carry the safety. Revisit if a pilot shows the classifier approving something the hook should have blocked.
**Answer:** _pending_

### Q9. How should values carry between commands?
**Why it matters:** lesson 13 (a resume after `/tmp` was lost) and copy errors between commands.
**Options:**
- **A. Both state and arguments.** Operations write non-secret carried values (SHAs, execution IDs, times) to `.agent-run/<run-id>/state.json` and print them. Arguments stay explicit, and `ad` warns when an argument differs from state.
- **B. Arguments only**, as today.
- **C. State only.** Operations read their inputs from state.
- **D. Other**: describe.

**Recommendation:** A. It keeps each command readable in the session and the Record, and a resumed session can rebuild context from state.
**Answer:** _pending_

### Q10. Which modules ship in the first version?
**Why it matters:** this sets scope and effort, and whether writes on test exist in the kit at all.
**Options:**
- **A. `core`, `traffic`, and `aws-read-extra` in v1.** `live-user` (Cognito users, conditional writes, cleanup) in v1.1 as an opt-in module. Drills stay per-spec extensions.
- **B. All four in v1**, including `live-user`.
- **C. `core` only in v1.**
- **D. Other**: describe.

**Recommendation:** A. It covers BT and RA fully, and RL except its Live check. `live-user` writes to Cognito and DynamoDB, so it deserves its own review and IAM statement.
**Answer:** _pending_

### Q11. What should the stage-file contract be?
**Why it matters:** other projects need a predictable file location and format.
**Options:**
- **A. Keep `.env-<stage>` at the repository root**, plain `NAME=value` lines, with names and classes declared in the manifest. Preflight checks ignore status and mode, and the setup skill adds an explicit `.gitignore` line when needed.
- **B. Move them to `.agent-run/stages/<stage>.env`.**
- **C. Share one format with the `manual-cli-tests` skill's `.env.sh`.**
- **D. Other**: describe.

**Recommendation:** A. It needs no change to your current files, and the explicit ignore line covers projects without the `.*` rule. C mixes a tester's interactive file with agent-only files.
**Answer:** _pending_

### Q12. How should specs use the kit?
**Why it matters:** each spec now repeats 400 to 700 lines of authority rules, runbook design, and an AGENT-DEPLOY addendum. This is where R6 saves the most time after setup.
**Options:**
- **A. Specs cite `references/agent-run-policy.md` at a version** and write only what differs (caps, extra modules, DF decisions, extension operations) in one "Agent run" section of design.md, plus `agent-run.json`. No AGENT-DEPLOY.md.
- **B. Keep an AGENT-DEPLOY.md per spec**, generated by the setup skill from the manifest and the run file.
- **C. Other**: describe.

**Recommendation:** A. A policy that is written once and versioned is easier to review than one regenerated every spec, and requirements can cite it by section.
**Answer:** _pending_

### Q13. How should the kit be piloted?
**Why it matters:** the first live run proves V1 to V4 and the rules.
**Options:**
- **A. A read-only pilot first.** On `test` (now at `699e2b6`) and `beta`: preflight, probe, idle, and the newest execution's actions and build lines, with no push and no traffic. Then the next real spec uses the kit end to end.
- **B. Use it end to end on the next real spec.**
- **C. Other**: describe.

**Recommendation:** A. It checks the rules, hook, profiles, and output with no deploy at stake. The owner approves the pilot's AWS reads before it runs.
**Answer:** _pending_

### Q14. Spin-offs: confirm each disposition
**Why it matters:** these are outside this spec's scope (Section 7).
- **S1. Evaluate a local MCP server with the same operation catalog.** Recommendation: create separately after the pilot.
- **S2. Clean up the user and workspace permission files** (owner task, done during migration step 2). Recommendation: fold into the migration as an owner task.
- **S3. Multi-file skill support in Atlantis agent assets.** Recommendation: create separately; it blocks publishing through the Atlantis MCP server only.
- **S4. Fix the two known flaky tests.** Recommendation: keep as the existing owner task.
- **S5. Align `test-requirements.md` with the no-stash rule.** Recommendation: note only.

**Answer:** _pending_
