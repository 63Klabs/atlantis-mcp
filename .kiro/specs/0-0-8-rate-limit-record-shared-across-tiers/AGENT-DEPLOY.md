> **Historical.** Superseded by the agent-deploy kit 1.0.0 ([0-0-8-agent-deploy-kit](../0-0-8-agent-deploy-kit/)).
# Agent command shapes and permission rules for this spec

This addendum makes the runbook in [design.md](design.md) (R0 to R12) run without approval prompts. It builds on [../0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md](../0-0-8-check-bucket-access-tag/AGENT-DEPLOY.md), which found that Kiro allows only command shapes that match an allow rule exactly, and that a model judge (`approve-for-me`) refuses anything unmatched.

It changes the shape of commands only. Behavior, authority (Requirement 12), and secret handling (Requirement 13) stay as written. Where this file and a design.md block differ in shape, this file wins.

## Why the design's blocks would stall

Kiro splits a command at `;`, `&&`, `||`, and `|` and checks each part. These shapes in design.md R0 to R10 have no matching rule:

| Shape in design.md | Effect |
|--------------------|--------|
| `SHA=…`, `EXEC=…`, `BUILD_ID=…`, `SD="$(…)"`, `M=$(…)` | Variable assignments always ask |
| `for pkg in …; do … done`, `( cd … && … )`, `{ …; }`, `[[ … ]] \|\| { …; }` | Loop headers and groups are checked as parts and ask |
| `read -r GROUP STREAM < <(…)` | Asks |
| `aws codebuild`, `lambda`, `cognito-idp`, `dynamodb`, `cloudwatch …` | No rule |
| `aws logs … "${AWS_ARGS[@]}"` | Existing rule needs a literal `--profile` |
| `. /tmp/rl0-0-8.XXXXXX/runbook.sh` (random directory) | No rule |
| `rl_*` functions | No rule |
| `chmod`, `date`, `cmp`, `npm ci` | No rule |

The fix from the earlier spec applies: every agent command is a chain of simple parts that each match a rule, and all logic lives in runbook functions. Kiro does not parse function bodies.

## Command shape contract

1. **No assignments, loops, groups, or subshells in a command.** Put them in a function. Commands pass values as arguments.
2. **Stage commands** (the design's Test and Beta forms) become the three lines below. The tool's `cwd` is the repository root, so the `cd "$(git rev-parse --show-toplevel)"` part is dropped. `<rb>` is the literal path printed by `mktemp -d /tmp/rl0-0-8.XXXXXX`.

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; set -a; . ./.env-test; set +a; . <rb>/runbook.sh && rl_aws_args && rl_idle
   ```

   For `beta`, load `. ./.env-beta` instead. Exactly one function call follows `rl_aws_args`, so every part matches one rule.
3. **No-stage commands** start with the `unset` line, then `set +x`, then simple parts. The local gate runs one package per call, with no loop:

   ```bash
   unset PREFIX PROJECT_ID STAGE_ID REGION PROFILE PIPELINE_ARN APPLICATION_STACK_NAME NETWORK_STACK_NAME CLOUDFRONT_DIST_ARN CLOUDFRONT_DOMAIN MCP_ENDPOINT TEST_MCP_API_KEY BETA_MCP_API_KEY AGENT_TEST_EMAIL; set +x; cd application-infrastructure/src/lambda/read-function && npm ci --include=dev && timeout 300s npm run lint && timeout 300s node --experimental-vm-modules ./node_modules/jest/bin/jest.js
   ```

   `cmp` checks and the process counts are separate calls.
4. **Commits** use a message file written with `printf` and a `0600` path inside `<rb>`, then `rl_scan <rb>/msg.txt` as a Test command and as a Beta command, then `git commit -F <rb>/msg.txt`. No variable assignment.
5. **Agents call only the function names in the table below.** A body may change; a name or argument list may not, because the rules match the call text. A new name needs a person to add a rule first.
6. **Tool timeouts.** Polling calls (`rl_poll` with 14 polls) need `timeout` 900000 ms. Local Jest calls need 600000 ms.

## Function contract

Task 10.2 writes all of these into `<rb>/runbook.sh`, using the code already given in design.md R0 to R10 as the bodies. Every function prints only statuses, counts, IDs, SHAs, numbers, and filtered redacted lines. Each `rl_live_*` function and `rl_cleanup` runs `rl_guard` itself before any Cognito admin or Users table call, so no raw `aws cognito-idp` or `aws dynamodb` command is ever written by an agent.

| Function | Arguments | Replaces | Prints |
|----------|-----------|----------|--------|
| `rl_aws_args` | none | R0 | nothing |
| `rl_scan` | `<msg-file>` | R2 | `MATCH …`, `SKIPPED …`, or `scan ok` |
| `rl_scan_files` | `<file>...` | R12 | same |
| `rl_redact` | stdin | R9 | redacted text |
| `rl_idle` | none | R3 idle check, R10 B2 | newest executions, then `idle` or `busy` |
| `rl_exec_for_sha` | `<sha>` | R4 | execution ID or `none` |
| `rl_poll` | `<exec-id> <polls>` | R4 | one status per poll |
| `rl_actions` | `<exec-id>` | R4 action list | stage, action, status, times |
| `rl_build_lines` | `<exec-id> <Build\|PostDeploy>` | R4 Build block, R5 | filtered redacted log lines |
| `rl_stack_status` | none | R5, R10 B6 | `StackStatus` |
| `rl_deploy_time` | `<exec-id>` | R5 | epoch milliseconds of the Deploy action |
| `rl_api_base` | none | R6 | `api base ok` |
| `rl_check_mcp` | none | R6 unkeyed MCP | `status=… limit=… remaining=…` |
| `rl_check_profile_anon` | none | R6 | `status=…` |
| `rl_log_scan` | `<read\|auth> <start-ms> [<end-ms>]` | R6, R7 step 11 | count, plus filtered lines when not `0` |
| `rl_q8` | `<read\|auth>` | R6 | the eight settings |
| `rl_live_init` | `<run-id> <run-start-epoch>` | R7 steps 0 to 2 | time rule, `AGENT_TEST_EMAIL ok`, `record ok`, or the skip reason |
| `rl_live_signup` | `<n>` | R7 step 4 | `signed up agent user <n>` or the error name |
| `rl_live_confirm` | `<n>` | R7 step 5 | `guard ok`, `confirmed`, `verified` |
| `rl_live_signin` | `<n>` | R7 step 6 | `signin ok` |
| `rl_live_key` | `<n>` | R7 step 7 | `status=200`, `key ok` |
| `rl_live_find` | `<n>` | R7 step 8 | `items=1` |
| `rl_live_tier` | `<n> <paid\|private>` | R7 step 9 | `tier=… status=… limit=… remaining=…` |
| `rl_live_profile` | `<n>` | R7 step 10 | `status=… tier=… limit=… remaining=…` |
| `rl_cleanup` | `<n>` | R8 | `user gone`, `record gone` |
| `rl_rollback_count` | `<iso-time>` | R10 B6 | a number |
| `rl_alarm_states` | `<sha>` | R10 B7 | `<logical id> <state>` per alarm |

Internal helpers, never called from a command: `rl_secret_dir`, `rl_curl`, `rl_address`, `rl_guard`.

The `rl_live_*` functions validate `<n>` (`^[1-9]$`) and the tier (`paid` or `private`). `rl_cleanup` removes the Agent user from the Run record only after both confirmations print.

## Rules to add

Agents cannot edit `~/.kiro/settings/`, so a person adds these. Put them in the workspace file `~/.kiro/workspace-roots/7cfe3063d7236cf7/permissions.yaml` (it already holds this repository's rules), under `rules:`.

### Allow

```yaml
  - capability: shell
    effect: allow
    match:
      # Runbook source line, random directory from mktemp
      - ". /tmp/rl0-0-8.*/runbook.sh"
      - "chmod 700 /tmp/rl0-0-8.*"
      # No-stage commands not covered today
      - "npm ci *"
      - "cmp *"
      - "date -u *"
      # Runbook functions
      - "rl_aws_args"
      - "rl_scan *"
      - "rl_scan_files *"
      - "rl_redact"
      - "rl_idle"
      - "rl_exec_for_sha *"
      - "rl_poll *"
      - "rl_actions *"
      - "rl_build_lines *"
      - "rl_stack_status"
      - "rl_deploy_time *"
      - "rl_api_base"
      - "rl_check_mcp"
      - "rl_check_profile_anon"
      - "rl_log_scan *"
      - "rl_q8 *"
      - "rl_live_init *"
      - "rl_live_signup *"
      - "rl_live_confirm *"
      - "rl_live_signin *"
      - "rl_live_key *"
      - "rl_live_find *"
      - "rl_live_tier *"
      - "rl_live_profile *"
      - "rl_cleanup *"
      - "rl_rollback_count *"
      - "rl_alarm_states *"
```

The clean-stage `unset`, `set -a`, `set +a`, `set +x`, `. ./.env-test`, and `. ./.env-beta` parts are already allowed in the user file. `git *`, `gh issue *`, `gh auth *`, `mktemp *`, `timeout *`, `node *`, `npm run *`, `printf *`, `rm *`, and `cd *` already cover the rest.

### Deny

The current push denies miss two forms that the spec forbids (Requirement 12.2). `git push origin dev --force` and `git push origin HEAD:refs/heads/main` pass them today. Add:

```yaml
  - capability: shell
    effect: deny
    match:
      - "git push *main*"
      - "git push *--force*"
      - "git push * -f*"
      - "git push *--mirror*"
      - "git push *--delete*"
      - "git push *--all*"
      - "git push origin :*"
      - "git reset *--hard*"
      - "awk *.env-*"
      - "cut *.env-*"
      - "sort *.env-*"
      - "diff *.env-*"
```

Deny rules win over the broad allows. They do not stop `echo "$VAR"`, `printf`, or `node -e` from printing a value; the spec's instructions and the redaction function cover that.

## Verified before the run

- `.env-test` and `.env-beta` load one at a time, define exactly the variables the design lists, and each file's AWS profile returns credentials. Values were not printed.
- `.env-test` has a valid `AGENT_TEST_EMAIL` (one `@`, no `+`, no whitespace) and no `BETA_MCP_API_KEY`. `.env-beta` has no test-only value.
- `.env-test`, `.env-beta`, and `.agent-run` are git-ignored. The spec's new source, fixture, and record paths are not.
- `gh` is logged in. The `github` remote is `https://github.com/63Klabs/atlantis-mcp.git`; the spec expects that repository. `amazon-cognito-identity-js@6.3.22` resolves on the registry.
- `dev`, `test`, `beta`, and `main` all sit at `4db76a2`, so the `test` fast-forward and the ride-along check start clean. Only `TODO.md` is modified.
- No file this plan edits has changed since `3e93dfe` (the code and the documents), so the line references in tasks.md still hold.
- The changelog has one `(unreleased)` heading, `## v0.0.8 (unreleased)`.

## Known gaps

- Task 1.2's expected counts (2 suites and 169 tests, 197 and 2,361, 45 and 559) were read at `3e93dfe`. The `0-0-8-check-bucket-access-tag` commits since then added tests, so the read-function and auth-function counts will be higher. Record the counts found. Only a failure blocks the run.
- `.env-test` and `.env-beta` are mode `0644`. `chmod 600 .env-test .env-beta` is advised.
- `approve-for-me` stays on. A command that matches no rule can still be refused with a "sources a .env file" message. If one is, copy the refusal text, add the missing rule, and rerun.
- Existing allows `aws cloudformation *`, `curl *`, `gh api *`, `git *`, `rm *`, `cat *`, and `echo *` are wider than this work needs. Tighten them after the run.
- Beta polling takes about 30 minutes longer than `test`; follow it in several `rl_poll` calls.
- The Live check needs the profile page's API base to be reachable by an Agent user. On a stage with origin protection on (`ApiIsBehindCloudFront` true) and no custom domain, the page's API base is the raw `execute-api` host, which the ingress guard refuses with `401` before authentication; the first run of this spec was blocked by it. `rl_api_base` now prints `api base kind: execute-api` or `api base kind: custom domain` (no value), so an agent can see it before it creates a user. Run the Live check only when it prints `custom domain`, or on a stage without origin protection.
