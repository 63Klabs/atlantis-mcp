# Agent-run deploys

This page is for developers and maintainers who let an agent deploy a spec's change to the `test` and `beta` stages and check the result. It describes the `agent-deploy` kit, the files it adds to a project, the commands an agent runs, and how to fix each `STOP` it prints. Administrators who deploy the agent roles read [Agent access roles](../admin-ops/agent-access-roles.md).

## What the kit is

The kit is two Kiro skills under `.kiro/skills/`:

- [`agent-deploy`](../../.kiro/skills/agent-deploy/SKILL.md) holds the code (`scripts/`), the rules an agent follows ([agent-run policy](../../.kiro/skills/agent-deploy/references/agent-run-policy.md)), the Record template, and the `agent-access.yml` template.
- [`agent-deploy-setup`](../../.kiro/skills/agent-deploy-setup/SKILL.md) adds the kit to a project and prints the steps that only a person can do.

An agent runs one command, `.kiro/agent-deploy/ad` (the Shim). The Shim starts one Node process with a cleaned environment. That process reads one Stage file, derives resource names from the Atlantis naming convention, reads secrets from SSM Parameter Store when an operation needs them, makes read-only AWS calls through an allowlist, and prints only masked lines. Nothing the agent does through the kit writes to AWS. The agent's one write is a `git push` of `dev`, `test`, or `beta`, and the pipeline does the deploying.

The kit reaches `test` and `beta` only. A prod stage is out of reach of every operation.

### What the kit does not protect against

The identity is the boundary. The agent roles, and the git role or GitHub ruleset, decide what can happen. The other layers reduce mistakes and do not stop a determined actor:

| Layer | What it catches | What it cannot stop |
|-------|-----------------|---------------------|
| Agent roles in AWS ([agent access roles](../admin-ops/agent-access-roles.md)) | Every AWS write, every prod read, reads of the `TEST` and `PROD` parameter trees | Anything done with an owner profile (see [Transition mode](#transition-mode)) |
| Git role or GitHub ruleset | A push to any branch except `dev`, `test`, and `beta` | A push made with the owner's own credential |
| Kiro permission rules (`ad local rules`) | Raw git rewrites, Stage file reads, raw `aws ssm`, AWS write verbs | Commands inside a script that the rules cannot see |
| [Guard hook](#guard-hook) | The same shapes as the rules, in every shell command | `node -e`, a script file, an alias, or another path to the same effect |
| `ad` checks | A wrong stage, wrong account, prod StageId, bad argument, `TEST` or `PROD` SSM path, request cap | Code that does not use `ad` |
| `CHECKSUMS` | An accidental edit of a file under `scripts/` | Someone who edits a file and `CHECKSUMS` together |
| Static Extension checks | An Extension that reads a file or the environment by mistake | Any code written to avoid the check. It is a lint, not a sandbox |

The agent can edit the kit, because it can write files. The checksum and code review catch accidents and changes. IAM bounds the rest.

Two more limits come from how masking works:

- A Secret is masked only while an operation holds it. An operation that never reads a Secret cannot mask one. `build-lines`, `build-failure`, and `log-scan` print log text, so a Secret that a build writes to its log prints as it appears there. Keep Secrets out of build logs.
- The commit scan runs one child process for each Stage, and each child masks only its own Stage's values. A `MATCH` line can print a path that holds another Stage's identifier.

The profile name and SSM path appear in the process list while a command runs. The kit assumes one user on the workstation.

## Files in a project

| Path | Committed | Holds |
|------|-----------|-------|
| `.kiro/skills/agent-deploy/`, `.kiro/skills/agent-deploy-setup/` | Yes, or installed as a power | The kit |
| `.kiro/agent-deploy.json` | Yes | The Manifest: Stages, names, SSM roots, requests, gate packages, caps, hook mode. No account ID, ARN, URL, or profile name |
| `.kiro/agent-deploy/ad` | Yes | The Shim, identical to `scripts/shim/ad` of the kit |
| `.kiro/agent-deploy/requests/` | Yes | Request bodies the Manifest names |
| `.kiro/agent-deploy/ext/<name>.mjs` | Yes | [Extensions](#add-an-extension) |
| `.kiro/hooks/agent-deploy-guard.json` | Yes | The [Guard hook](#guard-hook) definition |
| `.kiro/specs/<spec>/agent-run.json` | Yes | A spec's [Run file](#how-a-spec-uses-the-kit) |
| `.kiro/specs/<spec>/VERIFICATION.md` | Yes | The Record of a Run |
| `.env-<stage>` (for example `.env-test`) | No, git-ignored | The Stage file: identifiers and `ssm:` references. Mode `0600` |
| `.agent-run/` | No, git-ignored | Run state, see below |
| `~/.kiro/workspace-roots/<hash>/permissions.yaml` | No | The permission rules a person installs |

`.agent-run/` holds:

| Path | Holds |
|------|-------|
| `current` | The current Run ID |
| `<run-id>/state.json` | Carried values: execution IDs, start times, commit SHA, deployment IDs, pushed SHAs |
| `<run-id>/preflight.txt` | The summary of the last preflight |
| `<run-id>/msg.txt` | A commit message, written by the agent with a file tool |
| `requests-<stage>.log` | One line for each request: UTC time, Stage, request ID, HTTP status |
| `hook.log` | Hook decisions in `observe` mode, and hook errors |
| `hosts.sha256` | The sha256 of each endpoint host resolved in a Run |
| `lock-<scope>` | A lock held by a running operation |

The kit writes a value to `state.json` only for a fixed list of keys, and only when the value matches the pattern for that key. No identifier and no Secret can be stored.

## Command forms

Run commands from the repository root. `<stage>` is a Stage name from the Manifest.

```bash
.kiro/agent-deploy/ad <stage> <operation> [arguments]
.kiro/agent-deploy/ad local <operation> [arguments]
```

A commit and the three pushes are written as follows:

```bash
git add -- <path> <path>
.kiro/agent-deploy/ad local commit <msg-file>
git push <pushRemote> <devBranch>
git push <pushRemote> <devBranch>:test
git push <pushRemote> <sha>:refs/heads/beta
```

Rules for every command:

- `ad` checks each argument against a fixed pattern and prints `refused: argument <n>: <type>` for a bad one. It never prints the argument.
- Pass a printed value to the next command as a literal. Do not use variables, loops, subshells, here-documents, or `NAME=value command`.
- Run one mutating command per tool call.
- Use the tool timeout listed for the operation in the [operations table of SKILL.md](../../.kiro/skills/agent-deploy/SKILL.md#operations).

Exit codes:

| Code | Meaning |
|------|---------|
| `0` | The operation succeeded |
| `1` | A check failed, or a `STOP` line was printed |
| `2` | A refused argument, operation, or Stage |
| `3` | A setup or kit problem: checksum, Manifest, internal error, unreachable Secret, or most AWS errors |

## Operations

The kit's registry (`scripts/lib/ops.mjs`) is the source of truth. The [operations table in SKILL.md](../../.kiro/skills/agent-deploy/SKILL.md#operations) lists every operation with its arguments and tool timeout, and a kit test fails when the table differs from the registry. This section groups them by purpose.

| Group | Operations | What they do |
|-------|-----------|--------------|
| Follow the pipeline | `idle`, `exec-for-sha`, `poll`, `actions`, `exec-start`, `stack-status` | Wait for an idle pipeline, find the execution for a pushed commit, print its status, actions, and start time, and print a stack status |
| Read build and function logs | `build-lines`, `build-failure`, `log-scan` | Print allowlisted, masked lines from a CodeBuild log or a function's log group |
| Check the deployment | `alarms`, `alarm-check`, `alarm-history`, `metric-points`, `dg-check`, `deployments-since`, `function-config` | Read alarm states and settings, metric sums, CodeDeploy deployment groups and deployments, and a function's environment keys. These need the `aws-read-extra` module |
| Send traffic | `request` | Send one capped, logged HTTPS request that the Manifest defines. This needs the `traffic` module |
| Check a Stage | `names`, `probe` | Print each derived name as an Expression with `exists` or `missing`, and check that each read works and that the identity cannot write |
| Check before a push | `prepush`, `local refs`, `local ride-along`, `local gate` | Check the pipeline is idle and the push is an ancestor move, print branch positions, check changed paths against `rideAlong`, and run lint and Jest for the gate packages |
| Commit | `local commit` | Scan the staged lines and the message against every Stage's values, then commit |
| Setup and state | `local preflight`, `local rules`, `local selftest`, `local run-start`, `local state`, `local hook` | Check a project, print the rules to install, print tool versions, start a Run, print carried values, and run the Guard hook |
| Project checks | `x` | Run an [Extension](#add-an-extension) |

Notes on the operations:

- `local gate` uses `npm ci --include=dev --ignore-scripts` when `node_modules` is missing, so a package that needs an install script fails visibly. If Jest fails only in files listed under the Manifest's `knownFlakes`, the gate runs each one alone with its seed.
- `local refs` runs `git fetch` against the push remote before it compares branches. It changes remote-tracking refs only.
- `metric-points` waits 60 seconds between polls. Call it with `polls` 1 or 2 so it stays inside its tool timeout.
- `request` refuses anything but `https://`, follows no redirects, and keeps no response body. At the cap it prints `STOP: hourly cap`.
- `local commit` stages nothing. The agent stages each path by name, and never uses `git add -A`, `git add .`, or `git commit -a`.

## How a spec uses the kit

A spec that deploys or checks on a Stage does two things.

1. It cites the policy instead of repeating it. The policy is versioned, and a spec writes `agent-run-policy §<n> @1` for a section and states only where it differs.
2. It adds `.kiro/specs/<spec>/agent-run.json`, the Run file, which holds only the differences from the Manifest and the policy.

| Run file key | Required | Holds |
|--------------|----------|-------|
| `policy` | Yes | The policy version, for example `@1` |
| `commitPrefix` | Yes | The text every commit message's first line starts with |
| `rideAlong` | Yes | Path globs the spec's commits may change. `local ride-along` and `prepush` refuse a path outside them |
| `modules` | No | The modules the spec uses (`core`, `traffic`, `aws-read-extra`) |
| `caps` | No | `requestsPerStageHour` (1 to 60) and `correctivePushes` (0 to 5) |
| `extensions` | No | The Extensions the spec uses |
| `decisions` | No | DF items: decisions that may stop a Run, each with an `id` like `DF1`, a `question`, and a `default` |

The schema is [run-file.schema.json](../../.kiro/skills/agent-deploy/references/run-file.schema.json). The Run file may set a cap lower than the Manifest's and never higher. `ad` enforces only the Manifest's request cap. The agent keeps a lower cap by counting lines in `requests-<stage>.log`, and counts corrective pushes itself, because no operation counts them.

A Run follows the [agent-deploy skill](../../.kiro/skills/agent-deploy/SKILL.md): `local run-start`, `local preflight`, the local gate, a scanned commit, `prepush` and a push to `test`, the pipeline and the checks on `test`, then the same for `beta`. A read-only Run stops after the gate and runs only the checks that need no new deployment. The agent writes the result of each step into the Record, `VERIFICATION.md` in the spec directory, which follows the [Record template](../../.kiro/skills/agent-deploy/references/record-template.md). The Record holds names as Expressions, accounts as `<account-id>`, and UTC times, and never a Secret, a profile name, a host, or an address.

A refused command, a command that asks for approval, a `STOP`, and a `MATCH` end the step. The agent records the exact text and does not rewrite the command. A missing permission rule is a task for the owner.

## Transition mode

Transition mode is a period when an agent uses an owner profile instead of an agent role for a Stage. `local preflight` prints `WARN: owner profile (transition mode)` for each such Stage, and `probe` skips the write simulation. In this mode the roles do not bound the agent. Only the policy, the permission rules, and the Guard hook do.

- Read-only Runs may start in Transition mode.
- Pushes are allowed only after the broad AWS and `source` allows are removed from the permission files, and the Guard hook has been shown to receive and block shell commands in the IDE. Until then the agent makes no push and the owner pushes.
- The Record of a Transition mode Run names the identity kind and lists switching to the agent role as an owner task.

## Guard hook

`.kiro/hooks/agent-deploy-guard.json` runs `ad local hook` before each shell command (`PreToolUse`, matcher `shell`, timeout 10 seconds). The hook reads the command from `tool_input.command` and checks each part of it. The mode comes from `hookMode` in the Manifest, which only the owner changes.

| Mode | A command that matches | Any other command |
|------|------------------------|-------------------|
| `observe` | Appends `<utc> would-block <reason>` to `.agent-run/hook.log` and allows it | Allowed |
| `enforce` | Prints `agent-deploy guard: <reason>` and exits with 2, which blocks it | Allowed |

If the event has no `tool_input.command`, the hook logs `unparsed` with the top-level key names and allows the command. If the hook fails before it can decide (a stale checksum or an invalid Manifest), it logs `<utc> error <class>`. In `observe` mode the command still runs. In `enforce` mode the hook blocks with `agent-deploy guard: kit error`.

The reasons are `stage file`, `push`, `remote`, `aws`, `curl`, `profile`, and `stage id`. The hook prints only the reason, never part of the command. It reads profile names and StageIds from the Stage files into memory to check them.

Start in `observe` mode, run one command the hook should flag, and check that `hook.log` shows `would-block` and not `unparsed`. That shows the IDE passes the command field the hook expects. Then the owner sets `hookMode` to `enforce`.

## Add an Extension

An Extension is a small, committed, read-only check for one project or spec, such as a drill step that no operation covers. Use one instead of asking for a new permission rule.

1. Write `.kiro/agent-deploy/ext/<name>.mjs`. The name matches `^[a-z][a-z0-9-]{1,30}$`. The file exports `ops`, a map from an operation name (`^[a-z][a-z0-9_]{1,30}$`) to `{ args, run }`. `args` lists argument types from the table in SKILL.md, in order, with at most 8. `run(ctx, args)` returns `0` for success or `1` for a failed check.
2. Add the name to `extensions` in `.kiro/agent-deploy.json`.
3. Commit the file with `ad local commit`. `ad` refuses an Extension that is untracked or has staged or unstaged changes (`STOP: extension <name> not committed`).
4. Run it with `.kiro/agent-deploy/ad <stage> x <name> <op> [arguments]`.

```javascript
/**
 * Extension operations for one spec. Called as: ad <stage> x drill-check deployment_status <deployment-id>
 *
 * @type {Record<string, {args: string[], run: function(object, string[]): Promise<number>}>}
 */
export const ops = {
  deployment_status: {
    args: ['deploymentId'],
    async run(ctx, [deploymentId]) {
      // Read-only call through the extension allowlist
      const status = await ctx.aws('deploy', 'get-deployment',
        ['--deployment-id', deploymentId], 'deploymentInfo.status');
      ctx.print(`deployment status=${status}`);
      return status === 'Stopped' ? 0 : 1;
    }
  }
};
```

An Extension reaches the outside only through `ctx`:

| `ctx` member | Does |
|--------------|------|
| `aws(service, operation, params, query)` | One AWS read. Only `describe-*`, `get-*`, `list-*`, `filter-*`, and `batch-get-*` operations are allowed, and none under `ssm`, `secretsmanager`, `kms`, or `iam`. Under `sts` only `get-caller-identity` is allowed |
| `name(id)` | A derived name of this Stage |
| `lookup(id)` | A Lookup value from the Atlantis stacks |
| `withSecret(name, fn)` | Reads a Secret and passes it to `fn`. The value is masked while held |
| `request(requestId)` | Sends a request the Manifest defines, under the same cap and lock as `request` |
| `print(text)` | Prints one masked line |
| `state.get(key)`, `state.set(key, value)` | Reads and writes the Run state keys, and no others |
| `sleep(ms)` | Waits up to 60,000 ms |

`ad` refuses an Extension whose text contains `child_process`, `node:fs`, `'fs'`, `"fs"`, `process.env`, `process.binding`, `.env-`, `eval(`, `new Function`, `import(`, or `require(`. That check catches mistakes and is not a sandbox. The read-only role is the bound, and the review of the committed file keeps an Extension honest. `local preflight` lists each Extension that changed since the last Run a Record names.

## Troubleshooting

Copy a `STOP` or `refused` line into the Record exactly as printed. For a `STOP` that the table assigns to the owner or an administrator, the agent stops and reports it.

| What you see | Cause | Fix |
|--------------|-------|-----|
| `refused: argument <n>: <type>` (exit 2) | The argument does not match the pattern for its type | Check the operation's argument types in SKILL.md. Copy the value exactly as an earlier command printed it |
| `refused:` for an operation or Stage | The first word is not `local` or a Manifest Stage, or the operation does not exist | Check the spelling against the operations table. Add a Stage to the Manifest only through `agent-deploy-setup` |
| `refused: module <name> is not enabled` | The operation belongs to a module the Manifest's `modules` does not list | Add the module to `modules` in the Manifest |
| `STOP: agent-deploy kit not found` (exit 3) | The Shim found no kit in the project or the installed power | Install the power or copy both skill folders into `.kiro/skills/` |
| `STOP: kit checksum <path>` (exit 3) | A file under `scripts/` differs from `CHECKSUMS` | Restore the file from git. A maintainer who changed the kit on purpose runs `node .kiro/skills/agent-deploy/tests/tools/write-checksums.mjs` and commits the result |
| `STOP: manifest <pointer>: <message>` (exit 3) | The Manifest breaks the schema. The pointer names the key | Fix that key. The schema is [manifest.schema.json](../../.kiro/skills/agent-deploy/references/manifest.schema.json) |
| `STOP: kit major mismatch` (exit 3) | The Manifest's `kit` names another major version than `scripts/VERSION` | Set `kit` to `agent-deploy@<major>`, or install the matching kit |
| `STOP: stage file line <n> is not allowed` | The line is not `NAME=value`, or holds `export`, `$(`, a backtick, `${`, or an unquoted `;` | Fix the line number named. Never put a value in a Stage file that needs shell syntax |
| `STOP: stage file mode allows group or other access` | The Stage file is readable by others | `chmod 600 <file>` |
| `STOP: stage file is not ignored by git` | `.gitignore` does not list the Stage file | Add `.env-*` to `.gitignore` |
| `STOP: <NAME> must be an ssm: reference`, or `is not an allowed SSM path` | A Secret holds a value, or its path is outside `ssmRoots` or contains `..` | Store the value in SSM, and write `NAME=ssm:<path>` with a path under a Manifest root |
| `STOP: <NAME> path is for deployed applications` | The path has a `TEST` or `PROD` segment | Use a path under `/DEV/` |
| `STOP: STAGE_ID does not match the stage pattern`, or `matches a forbidden stage id pattern` | The Stage file names another stage, or a prod-like StageId | Fix `STAGE_ID`. The kit never runs against a prod StageId |
| `STOP: <NAME> is assigned to another stage` | The Stage file holds a Secret the Manifest assigns only to another Stage | Remove the line |
| `STOP: caller identity does not match ACCOUNT_ID` | The profile resolves to a different account | Check `ACCOUNT_ID` and `PROFILE` in the Stage file and the profile entry |
| `STOP: aws <service> <operation>: AccessDenied` | The identity cannot make the read | An administrator checks the deployed `agent-access` stack. Do not add a wider policy to the role |
| `STOP: aws <service> <operation>: <code>` (exit 3) | AWS rejected or failed the call | Record the code. Check that the stack and resource exist |
| `STOP: secret <NAME> unavailable (<code>)` | The parameter is missing, is not a `SecureString`, or the role cannot read it | Create it with `put-parameter --type SecureString` under an `ssmRoots` path, or check the role's `SsmRoot` |
| `STOP: busy <scope>` | Another process holds the lock for that Stage or `local` | Wait for it. Do not delete the lock file. A lock of a dead process is removed with `WARN: stale lock removed` |
| `STOP: hourly cap` | The Stage has used `caps.requestsPerStageHour` in this UTC hour | Stop sending to that Stage. Run reads, or continue in the next hour |
| `STOP: timeout <command>` (exit 3) | A child command ran past its limit | Retry once with the tool timeout from the table. A second timeout is a stop |
| `STOP: internal <ErrorClass>` (exit 3) | An unexpected error in the kit. The message is withheld because it may hold a value | Report it. Do not edit the kit to get past it |
| `STOP: poll limit <n> reached` from `poll`, or `busy` (exit 1) from `idle` | The pipeline is still running after the polls | Call the operation again, or wait for the pipeline |
| `STOP: gate failed <path>` | A gate package failed lint or tests | Fix the cause in your own files. Do not change the gate |
| `STOP: scan incomplete <stage>` | `local commit` could not resolve a Stage's Secrets or Lookup values, so it did not commit | Check the Stage's profile and Secrets with `local preflight`. This is an owner task |
| `MATCH <stage> <NAME> in <path or message>` | A staged line or the message holds a Stage value | Remove the value from the file or message, stage the path again, and run `local commit` again |
| `STOP: nothing staged`, `message does not start with the commit prefix`, or `index changed` | The commit gate's own checks failed | Stage the paths, start the message with the Run file's `commitPrefix`, and do not stage while `local commit` runs |
| `STOP:` from `prepush` (`pipeline busy`, `<remote>/<branch> is not an ancestor of ref`, `ref is not the tip of <remote>/test`, `ride-along <path>`) | The push is not safe yet | Wait for the pipeline, merge the remote branch, push the `test` commit to `beta`, or move the path into the spec's `rideAlong` |
| `STOP: extension <name> not committed`, `is not in the manifest`, or `contains <text>` | The Extension is untracked or edited, is not listed, or holds refused text | Commit it with `local commit`, list it in the Manifest, or remove the text named |
| `STOP: <action> allowed` from `probe` or `local preflight` | The identity can make an AWS write | Stop at once and make no further call. The administrator removes the permission. The profile may point at an owner role |
| `WARN: owner profile (transition mode)` | The Stage uses an owner profile | See [Transition mode](#transition-mode). Switch to the agent profile when the roles exist |
| `STOP: rule snippet not installed`, or `rule snippet: <n> lines missing` | The permission file lacks the block | Run `ad local rules` and have the owner add the block |
| A command is refused or asks for approval | A permission rule or the hook does not allow that command shape | Stop. Record the text. Do not rewrite the command |
| The hook blocks or delays a command it should allow | The hook is wrong or too strict | Stop and report it. The owner sets `enabled` to `false` in `.kiro/hooks/agent-deploy-guard.json` |

For setup problems, the [setup skill](../../.kiro/skills/agent-deploy-setup/SKILL.md) maps each `local preflight` `STOP` to the step that fixes it.

## Related documentation

- [Agent access roles](../admin-ops/agent-access-roles.md): deploying the read-only roles
- [Agent-run policy](../../.kiro/skills/agent-deploy/references/agent-run-policy.md): what an agent may do
- [Lessons](../../.kiro/skills/agent-deploy/references/lessons.md): each earlier problem and the operation that handles it
- [Testing](testing.md): how the kit's tests run in the Build stage
- [Release process](release-process.md): how `dev` moves through `test`, `beta`, and `main`
