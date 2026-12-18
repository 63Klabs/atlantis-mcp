> **Historical.** Superseded by the agent-deploy kit 1.0.0 ([0-0-8-agent-deploy-kit](../0-0-8-agent-deploy-kit/)).
# Agent-run deployments on `test` and `beta`: permissions and commands

This document records the Kiro permission rules and the command shapes that let spec-task agents commit, push, deploy, and check the `test` and `beta` stages with no approval prompts. It was written after running spec `0-0-8-check-bucket-access-tag` end to end. It is a record for reuse in other projects, not a finished guide. A fuller review is planned.

Sources: `design.md` sections E0 to E16 in this directory (the runbook code and rules), `tasks.md` "Rules for the whole plan", and the owner's `~/.kiro/settings/permissions.yaml`.

## Overview

The agents work from three things:

- **Stage files.** `.env-test` and `.env-beta` in the repository root hold the stage values (account, profile, pipeline ARN, stack names, endpoints). They are git-ignored and exist for agent use only. The values are never printed, written to a spec file, or committed.
- **A runbook of shell functions.** `${TMPDIR:-/tmp}/bucket-tag-runbook.sh` holds the functions the agents call (code only, no values). The code is in `design.md` E0 to E14. Task 1.2 recreates the file.
- **Permission rules.** `~/.kiro/settings/permissions.yaml` allows each exact command shape and denies the dangerous ones.

The work follows the platform branch model: commit on `dev`, push `dev`, push `dev:test`, and after the test gate push the verified SHA to `beta`. Agents never touch `main` or the `github` remote.

## How Kiro decides, and why exact shapes matter

Kiro splits a shell command at `;`, `&&`, `||`, and `|` and checks each part against the rules. Deny beats ask, ask beats allow, and allow beats the weakest effect, `evaluate`. With `policies: approve-for-me` in the file, a model judges any part that no rule covers. In this project that model refused several stage commands with the text "sources a .env file that likely contains credentials", and it did so inconsistently. The fix that worked was to make every part of every agent command match an allow rule, so the model is never asked.

What this means in practice:

- **Match the command text, not the intent.** `. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh"` does not match a rule written as `. /tmp/bucket-tag-runbook.sh`. Allow the form the agents actually run.
- **Each runbook function needs a rule.** A new function name with no rule goes to the model and can be refused. Agents should call only existing function names. They may change a function's internals (the name and call shape stay the same, so the rule still matches).
- **A variable assignment always asks.** `M=$(mktemp)` or `export X=1` has no default allow rule. The runbook sets `MSG_FILE` itself, so commands pass `"$MSG_FILE"` and never assign.
- **Sub-agents follow the parent session's policy.** Put the rules in the user file (or the workspace file under `~/.kiro/workspace-roots/`), not in an agent profile.
- **Agents cannot edit the rules.** Writes to `~/.kiro/settings/` are always denied for agents, so a person adds every rule.

## Rules in `~/.kiro/settings/permissions.yaml`

The file is user scope, so it applies to every project. Add these under `rules:`. Project-specific names are marked in the next section.

### Stage-file loading and the runbook (allow)

```yaml
  - capability: shell
    effect: allow
    match:
      # Clean-stage prefix (one stage per command)
      - "unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL"
      - "set -a"
      - "set +a"
      - "set +x"
      - ". ./.env-test"
      - ". ./.env-beta"
      # Runbook source line, in the exact form the agents run
      - '. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh"'
      # Setup and commit functions
      - "stage_init *"
      - "names_check"
      - "commit_msg *"
      - "scan_staged *"
      - "scan_mark *"
      - "commit_scanned *"
      # Read-only stage checks
      - "buckets_load"
      - "p1_baseline"
      - "tag_state *"
      - "owner_state *"
      - "label_of *"
      - "policy_baseline"
      - "pipeline_newest"
      - "poll_idle *"
      - "find_execution *"
      - "poll_execution *"
      - "action_builds *"
      - "build_lines *"
      - "build_failure *"
      - "iam_check"
      - "mcp_call *"
      - "logs_check *"
      - "beta_extras *"
      - "policy_r5 *"
      - "redact"
      # Spin-off issue filing
      - "submit_draft *"
      - "draft_title *"
      - "draft_body *"
```

`commit_msg *` was missing from the owner's file when the spec finished. The commits still ran because the model approved that sub-command each time. Add it so they do not depend on the model.

### Guard rails (deny)

```yaml
  - capability: shell
    effect: deny
    match:
      - "git push * main*"
      - "git push github *"
      - "git push --force*"
      - "git push -f *"
      - "git push * +*"
      - "git reset --hard*"
      - "git rebase *"
      - "git commit --amend*"
      - "env"
      - "printenv"
      - "printenv *"
      - "cat *.env-*"
      - "head *.env-*"
      - "tail *.env-*"
      - "grep *.env-*"
      - "sed *.env-*"
```

Deny rules win over the broad allows in the same file (`git *`, `cat *`, `env`, `printenv *`, `grep *`, `sed *`). They cover the common ways to print a stage file. They cannot stop `echo $VAR`, so that rule rests on the spec's instructions.

The spec forbids force pushes, rebase, amend, and reset by instruction only. A `+branch` refspec forces a push without `--force`.

### Other allows the spec relied on (already common in the file)

- `git *` (add, commit, push, fetch, log, diff, show, status), `gh issue *`, `gh auth *`, `jq *`, `timeout *`, `cd *`, `ls *`, `cp *`, `rm *`, `mkdir *`, `printf *`, `echo *`, `ps aux`.
- Test runners: `node --experimental-vm-modules *`, `node *`, `npm run *`, `npm audit *`, `npx jest *`.
- AWS reads: `aws cloudformation * --profile *`, `aws logs * --profile *`, `aws iam get-* --profile *`, `aws sts get-caller-identity --profile *`. The runbook functions run their own `aws` calls inside the function body, which Kiro does not parse, so these are only needed for direct calls.
- `fs_write` on `**` and `fs_read` on `/tmp`.

Several of these are wider than the work needs (`rm *`, `curl *`, `gh api *`, `git *`). Tighten them in the fuller review.

### Policy line

```yaml
policies:
  - approve-for-me
```

Keep it while the allow rules are being proven. If the model still refuses a command that matches a rule, copy the full refusal text, then remove the line. Commands with no rule then prompt instead of being judged, and a prompt stalls an unattended run until someone answers.

## Command shapes

Every stage command starts with the Clean-stage prefix for exactly one stage, then sources the runbook and calls functions. Never load both stage files in one command, never carry a variable to the next command, never print a stage value.

### Test stage

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init test && buckets_load && iam_check
```

### Beta stage

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-beta; set +a; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init beta && buckets_load && logs_check 1797185782867
```

`stage_init <stage>` fails if the wrong stage file was loaded (the other stage's key must be unset). Functions that need the bucket list run after `buckets_load &&`.

### Commit through the secret scan (three separate commands)

```bash
. "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && commit_msg "<subject>"
```

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-test; set +a; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init test && scan_mark "$MSG_FILE"
```

```bash
unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set -a; . ./.env-beta; set +a; . "${TMPDIR:-/tmp}/bucket-tag-runbook.sh" && stage_init beta && scan_mark "$MSG_FILE" && commit_scanned "$MSG_FILE"
```

Stage the files first by explicit path (`git add -- <path>`, never `-A` or `.`) and check `git diff --cached --stat`. Each scan checks the staged diff and the message for every stage value and writes a marker bound to the staged tree and message. `commit_scanned` commits only if both markers match, then removes them. On a `MATCH`, replace the value with its expression, re-stage, and start again.

### Git operations the agents ran

```bash
git push origin dev
git push origin dev:test
git fetch origin test:test
git push origin <full verified test SHA>:refs/heads/beta
git fetch origin beta:beta
```

Before each push: `git fetch origin`, check `git log --format='%h %s' origin/<branch>..<ref>` for commits that do not belong, and run `poll_idle` for the stage.

### Local gate

Run Jest by calling the binary directly under `timeout`, never from a test file:

```bash
cd application-infrastructure/src/lambda/read-function
timeout 600s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
```

The local gate must cover every directory the buildspec loop builds, in the loop's order, and must also run with `DEPLOY_ENVIRONMENT=TEST`. In this spec the first `test` build failed because the local gate had run only read-function, and an `auth-function` test could not parse a new template tag. The second failure was a test that assumed the production cache lifetime.

## Runbook functions

| Function | Design section | What it does | Writes? |
|----------|----------------|--------------|---------|
| `stage_init <stage>` | E0 | Checks the right stage file is loaded, sets derived values | No |
| `names_check` | E1 | Compares variable names in both stage files with the known list | No |
| `commit_msg "<subject>"` | E2 | Writes `MSG_FILE` with the spec prefix | Local file |
| `scan_staged`, `scan_mark`, `commit_scanned` | E2 | Secret scan and gated commit | `git commit` |
| `buckets_load`, `tag_state`, `owner_state`, `label_of`, `policy_baseline`, `p1_baseline` | E3 | Bucket list, tag booleans, owner, policy baseline | No |
| `pipeline_newest`, `poll_idle` | E4 | Newest pipeline execution and idle check | No |
| `find_execution`, `poll_execution` | E6 | Find the execution for a SHA, poll to a final status | No |
| `action_builds`, `build_lines`, `build_failure`, `redact` | E7 | Action status, filtered build lines, failing lines, value redaction | No |
| `iam_check` | E8 | Stack status and the Read role's S3 permissions | No |
| `mcp_call` | E9 | Unkeyed MCP request, prints status and counts | HTTP only |
| `logs_check` | E10 | Counts of named log patterns since a time | No |
| `beta_extras` | E11 | Rollback events and alarm state on `beta` | No |
| `policy_r5` | E13 | Bucket policy shape check | No |
| `draft_title`, `draft_body`, `submit_draft` | E14 | Spin-off issue filing with a duplicate check | `gh issue create` |

AWS use is read-only and limited to the calls in E16. No tag, bucket policy, SSM, Secrets Manager, CloudFront, or Cognito write.

## Problems found and fixed in the runbook

These cost several round trips. Check for them when reusing the functions.

- **`--max-items` with `--output text` prints an extra `None` line.** `pipeline_newest` and `find_execution` then failed an anchored check: `poll_idle` could report a busy pipeline as idle, and `find_execution` never found an execution. Both now end with `| head -n 1`.
- **`build_failure` needed wider output.** The original `build_lines` prints only from `Processing function:`, which shows nothing for a failure earlier in the build. `build_failure` now prints the last real processing line, the lines after it, and the lines around the first error. Its `<line count>` argument is validated but no longer sets the output size.
- **`poll_execution` and `action_builds` need no change** (no `--max-items`).

These fixes are recorded as deviations in `VERIFICATION.md` and synced into `design.md` E4, E6, and E7.

## Reusing this in another project

Change these, and keep the structure:

- **Names.** The runbook file name (`bucket-tag-runbook.sh`), the commit prefix in `commit_msg` (`0-0-8-check-bucket-access-tag: `), and `BASELINE_DIR` are specific to this spec. Use one runbook per spec or a shared project-level one.
- **Stage variables.** The `unset` list and `STAGE_VARS` must name every variable the stage files define. `names_check` reports a new one.
- **Function bodies.** `buckets_load`, `tag_state`, `owner_state`, `policy_baseline`, `policy_r5`, and `iam_check` are specific to the bucket-tag change. `stage_init`, the E2 commit functions, E4, E6, E7, `logs_check`, and `beta_extras` are general and use the pipeline name, stack name, and log group from the stage file.
- **Permission rules.** Rule text must match the command text exactly, so keep the command shapes above fixed. Add a rule for every new function name before an agent first calls it.
- **Stage file contents.** The variables are `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, `PIPELINE_ARN`, `APPLICATION_STACK_NAME`, `NETWORK_STACK_NAME`, `CLOUDFRONT_DIST_ARN`, `CLOUDFRONT_DOMAIN`, `MCP_ENDPOINT`, `TEST_MCP_API_KEY` (test only), `BETA_MCP_API_KEY` (beta only), and `AGENT_TEST_EMAIL` (test only). Keep the files git-ignored.

## Known gaps for the fuller review

- The model judge (`approve-for-me`) is still enabled, and its refusals were inconsistent. A review should decide whether to keep it once all rules are proven.
- Several existing allows are broader than the work needs (`git *`, `rm *`, `curl *`, `gh api *`, `cat *`, `env`). The deny list covers the stage files and the worst git operations only.
- The runbook lives in `/tmp`, so agents source whatever file is there. That is acceptable on a single-user machine but not on a shared host. Moving it to a project path would need matching changes in the allow rules.
- Printing a value with `echo $VAR` or `printf` cannot be blocked by a pattern.
- Stage values reach the agent's shell environment. The secret scan, the redaction function, and the instructions are the only protection against a value being written to a file, a log, or a commit.
- Pipeline polling takes up to 14 minutes per call and needs a tool timeout of 900000 ms.
