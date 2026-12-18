---
name: agent-deploy-setup
description: Adds the agent-deploy kit to an Atlantis project. Writes the Manifest (.kiro/agent-deploy.json), the Shim (.kiro/agent-deploy/ad), the guard hook file in observe mode, and the .gitignore lines. Then prints the steps only a person can do, namely the stage-file lines, the SSM put-parameter commands, the permission rule snippet, the agent-access.yml deployment, the AWS profile entries, and for GitHub sources the ruleset and token. Finishes with local preflight and maps each STOP to its step. Use when asked to set up, install, add, or configure agent-deploy, agent-run, or the stage guard in a project. Do not use it to run a deployment (use agent-deploy).
---
# Add the agent-deploy kit to a project (agent-deploy-setup)

This skill is a numbered procedure. It writes the project files that hold no identifiers and prints every step that touches AWS, a Stage file, a permission file, or a GitHub setting, because an agent must not do those. It writes no spec files, so it needs no `(unreleased)` heading in `CHANGELOG.md`.

The kit lives in the sibling skill folder `agent-deploy` (`.kiro/skills/agent-deploy/` in the project, or `~/.kiro/powers/installed/agent-deploy/skills/agent-deploy/` for an installed power). `KIT` below means that folder. `SHIM` means `.kiro/agent-deploy/ad`. Commands run from the repository root.

## What this skill never does

- It never creates, edits, or reads a Stage file (`.env-<stage>`). It shows the lines in chat and the owner writes them.
- It never writes to `~/.kiro/settings/`, `.kiro/settings/`, or `~/.kiro/workspace-roots/`. The owner adds the permission rules.
- It never runs `aws`, `env`, or `printenv`, and never asks for a secret value. The owner types secret values in their own terminal. Never ask the user to paste one into the chat.
- It never overwrites an existing file without showing a diff and getting a yes (step 3).
- It never turns `approve-for-me` on or off, and never sets the hook to `enforce`.

## Procedure

### 1. Read the project

1. Read `AGENTS.md` and `.kiro/agent-deploy.json` if it exists. If the Manifest exists, this is an update: keep its values as the defaults for the questions below.
2. Find the Atlantis pipeline template in use through the Atlantis MCP server (`get_template` by name) or by asking. Record its name and major version (for example `pipeline@2`). Do the same for the network and storage templates, if the project has those stacks.
3. Check that `KIT` exists and has `scripts/ad.mjs`. If it does not, stop and tell the user to install the power or copy both skill folders first.

### 2. Ask

Ask these questions together, with the answer found in step 1 as the suggested default. Do not ask for an account ID, an ARN, a URL, a profile name, or a secret. None of them belongs in the Manifest.

| Question | Manifest key |
|----------|--------------|
| Source type: `codecommit` or `github`? | none. Used in steps 8 and 10 |
| Which git remote do pushes go to? | `pushRemote` |
| Which remotes must never be touched (for example a mirror)? | `neverTouchRemotes` |
| Which branch does the agent work on? | `devBranch` |
| Which Stages, each with its branch, the StageId pattern, and `DeployEnvironment` (`TEST` or `PROD`)? A beta or staging stage is `PROD`. Never list `main` or a prod stage | `stages.<name>` with `branch`, `file` (`.env-<name>`), `stageId` (a regular expression such as `^test$`), `deployEnvironment` |
| Which StageId patterns must never be accepted? Suggest `^p` | `forbiddenStageIds` |
| Which templates (pipeline, network, storage) and versions? | `templates` |
| Which gate packages (lint and test commands before a push)? Offer the list read from the build commands in `buildspec.yml`, in its order | `gate.packages` (`kind` `npm` with a `path`, or `python-unittest` with a `path` and a `pattern`) |
| Which secrets or personal values do the checks need, and in which Stages? | `variables` with class `secret` or `pii`, `source` `ssm`, and `stages` |
| Which SSM root holds the agent's secrets? Default `/DEV/`. Never `/TEST/` or `/PROD/` | `ssmRoots` |

Ask about requests, endpoints, extensions, known flaky tests, and extra modules only if the user raises them. The schema [manifest.schema.json](../agent-deploy/references/manifest.schema.json) lists every key.

### 3. Write the project files

Write each file below with a file-writing tool. For each one that already exists, show a diff against what you would write, ask, and write only after a yes. Skip a file whose content already matches.

1. **The Manifest**, `.kiro/agent-deploy.json`. Start from this and add the answers. It always holds the six identifier variables and `"kit": "agent-deploy@1"`. It holds no account ID, ARN, or URL, and no profile name. `ad` refuses a Manifest in which any string (except a request body) holds a 12-digit number, an `arn:` value, or an `http(s)://` URL.

   ```json
   {
     "kit": "agent-deploy@1",
     "templates": { "pipeline": "pipeline@2", "network": "network@0.2", "storage": "storage-s3-artifacts@2" },
     "pushRemote": "origin",
     "neverTouchRemotes": [],
     "devBranch": "dev",
     "stages": {
       "test": { "branch": "test", "file": ".env-test", "stageId": "^test$", "deployEnvironment": "TEST" },
       "beta": { "branch": "beta", "file": ".env-beta", "stageId": "^beta$", "deployEnvironment": "PROD" }
     },
     "forbiddenStageIds": ["^p"],
     "variables": {
       "PREFIX": { "class": "identifier" },
       "PROJECT_ID": { "class": "identifier" },
       "STAGE_ID": { "class": "identifier" },
       "REGION": { "class": "identifier" },
       "ACCOUNT_ID": { "class": "identifier" },
       "PROFILE": { "class": "identifier" }
     },
     "ssmRoots": ["/DEV/"],
     "gate": { "environments": ["TEST", "PROD"], "packages": [] },
     "hookMode": "observe"
   }
   ```

   Defaults apply to every key left out: `modules` is `["core"]`, `caps` is 45 requests per Stage per UTC hour and 3 corrective pushes, `hookMode` is `observe`.

2. **The Shim**, `.kiro/agent-deploy/ad`. Copy `KIT/scripts/shim/ad` byte for byte, then set mode `0755` (`chmod 755 .kiro/agent-deploy/ad`, its own tool call). Do not edit it. The kit checks its own `scripts/CHECKSUMS`, not the Shim.

3. **The guard hook file**, `.kiro/hooks/agent-deploy-guard.json`, in `observe` mode (the mode comes from `hookMode` in the Manifest, not from this file):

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

4. **The `.gitignore` lines** (Requirement 3.6). Run `git check-ignore -v .env-test .agent-run/ .env-test.example` for each Stage file name. Where a path is not reported as ignored, append the missing lines below. Also append the `!` line when a `*.example` file would be ignored. If `.gitignore` already has a catch-all such as `.*`, the explicit lines are still added, so the rule survives its removal.

   ```text
   # agent-deploy
   .env-*
   !.env-*.example
   .agent-run/
   ```

   The Stage files must stay out of git. `local preflight` stops when `git check-ignore` does not report one.

Do not stage or commit anything. The owner reviews and commits these files.

### 4. Show the Stage-file lines (chat only)

For each Stage, show the lines below in chat, with the Stage's own name in place of `<stage-id>`. They come from [stage.env.example](../agent-deploy/references/stage.env.example). Tell the owner to create the file named in the Manifest (`stages.<stage>.file`) by hand, fill in every placeholder, and run `chmod 600` on it.

```text
PREFIX=<prefix>
PROJECT_ID=<project-id>
STAGE_ID=<stage-id>
REGION=<aws-region>
ACCOUNT_ID=<12-digit-account-id>
PROFILE=<prefix>-<project-id>-<stage-id>-agent
# one line per secret the Manifest lists for this Stage:
<SECRET_NAME>=ssm:/DEV/<prefix>-<project-id>-<stage-id>/<SECRET_NAME>
```

Rules to repeat to the owner:

- A line is `NAME=value`. No `export`, `$(...)`, backticks, `${...}`, or unquoted `;`. The file is read as text, never run.
- A secret is always `ssm:<path>`, never the value. The path starts with one of the Manifest's `ssmRoots`, has no `..`, and has no `TEST` or `PROD` segment.
- `PROFILE` is the AWS CLI profile of step 9, not the owner's own profile.
- Names the Manifest does not list are ignored with a warning.

### 5. Print the SSM commands (owner runs them)

For each secret in `variables`, and for each Stage that uses it, print one command. The path follows the Atlantis parameter convention `<ParameterStoreHierarchy>DEV/<prefix>-<project-id>-<stage-id>/<VARIABLE_NAME>`, which is `/DEV/<prefix>-<project-id>-<stage-id>/<VARIABLE_NAME>` when the hierarchy is `/`. A secret shared across projects may use another path under an `ssmRoots` entry.

```bash
aws ssm put-parameter \
  --profile <owner-profile> \
  --region <aws-region> \
  --name "/DEV/<prefix>-<project-id>-<stage-id>/<SECRET_NAME>" \
  --type SecureString \
  --value "<enter the value in your own terminal>"
```

Tell the owner to run each command in their own terminal, where the value does not reach this chat or the session transcript, and to use `--overwrite` only to replace a value on purpose. A personal value (class `pii`) is stored the same way.

### 6. Print the rule snippet and its target (owner installs it)

Run `.kiro/agent-deploy/ad local rules`, and copy its output into the chat. It starts with the target file line (`~/.kiro/workspace-roots/<hash>/permissions.yaml`) and the line `Add this block under rules: in that file. Agents cannot write it.` The `candidate:` lines at the end name the permission files that exist. An example of the whole block, for this repository's Manifest, is [rules-snippet.md](../agent-deploy/references/rules-snippet.md).

Tell the owner to paste the block, from the first `- capability:` line, under `rules:` in the one workspace permission file, with the two-space indent. Until then `local preflight` prints `STOP` lines for the missing rules, and the first commands of step 11 may ask for approval. That is expected. Say that the owner approves them once, and the agent does not rewrite a command that is refused.

If the Manifest is not valid, `local rules` prints the Manifest's `STOP` lines. Fix the Manifest (step 3) first.

### 7. Print the `agent-access.yml` deployment (an administrator runs it)

The template `KIT/templates/agent-access.yml` creates one read-only role per Stage (`<prefix>-<project-id>-<stage>-AgentReadOnly`) and, for a CodeCommit source, the git role `<prefix>-<project-id>-AgentGit`. An administrator deploys it once per Prefix and ProjectId as the stack `<prefix>-<project-id>-agent-access`, through the organization's SAM configuration scripts (the `config` and `deploy` scripts of its Atlantis SAM configuration repository), so the usual tags apply. The agent cannot change that stack. It is not part of the application stack and no pipeline deploys it.

Print this parameter table with the values the user gave. Use the Atlantis naming for `Prefix` and `ProjectId`.

| Parameter | Value |
|-----------|-------|
| `Prefix`, `ProjectId` | the project's Atlantis Prefix and ProjectId |
| `AgentStageIds` | the Stage names from the Manifest, comma separated (`test,beta`). Never the prod StageId |
| `ProdStageIdPattern` | the prod StageId (default `prod`). Every action on `<prefix>-<project-id>-<this>-*` is denied |
| `AgentPrincipalArns` | the ARNs of the specific people or SSO roles that may assume the agent roles. Never an account root |
| `SsmRoot` | `DEV`, one segment without slashes. Never `TEST` or `PROD` |
| `SourceType` | `codecommit` or `github` |
| `RepositoryName` | the CodeCommit repository name. Required for `codecommit`, empty for `github` |

Print these cautions with the command. They come from the V10 and V11 checks in the spec's Record. The first deploy proves them, and the Record holds the result.

- **SAM CLI version.** The template uses `Transform: AWS::LanguageExtensions` with `Fn::ForEach`. Run `sam --version` first. The AWS SAM documentation supports `Fn::ForEach` from SAM CLI 1.160.0 (a third-party article reports that version), while the CloudFormation page still says SAM CLI does not support it. If `sam deploy` fails while reading the template, update SAM CLI.
- **Capabilities.** The roles are named, so the deploy needs `CAPABILITY_NAMED_IAM`. The documentation does not say whether the transform also needs `CAPABILITY_AUTO_EXPAND`. Add it only if the change set asks for it, and put the change-set error text in the Record.
- **No `--use-previous-template`.** The transform turns parameter values into literals. When `AgentStageIds` changes on an update, give the template again. Do not use `--use-previous-template`.
- **A stack with no StageId.** The scripts name `<prefix>-<project-id>-storage` the same way, but confirm that they can deploy `agent-access.yml` without a StageId (V10). If they cannot, the administrator deploys it with the scripts' generic template path or as a service-role stack.
- **Limits that remain.** `logs:DescribeLogGroups` lists the log group names of every Stage, including prod, and `cloudwatch:GetMetricStatistics` reads metric values in any namespace, because neither action takes a resource ARN that the prod deny can match. Both are read-only.

After the deploy, the administrator gives the owner the role ARNs from the stack outputs. Put them in the profile entries of step 9 and nowhere in the repository.

### 8. GitHub sources: ruleset and token (the owner sets them in GitHub)

Skip this step for `codecommit`, where `agent-access.yml` creates the git role and denies pushes outside `dev`, `test`, and `beta`. For a GitHub source the template creates no git role, so these two settings give the same limits (Requirement 17.7). Print them as owner steps.

1. **A ruleset that limits `main` to the owner.** In the repository, open Settings, Rules, Rulesets, and create a branch ruleset that targets `main`. Turn on restrict creations, restrict updates, restrict deletions, and block force pushes, and require a pull request before merging. Keep the bypass list to the owner only. The agent's token must belong to an account that is not on the bypass list and is not a repository administrator.
2. **A fine-grained token for the agent.** Create it for the agent's account, with an expiry date, "Only select repositories" set to this one repository, and the repository permission Contents set to read and write. Leave every other permission unset (Metadata is read-only and added by GitHub). Store the token in the git credential store of the owner's machine, not in the repository, a Stage file, or a profile. The agent never sees it.

The branches `dev`, `test`, and `beta` stay open to the token, because the pipelines run from them. A push to a pipeline branch from the push remote is the only write the agent makes.

### 9. Print the AWS profile entries (the owner adds them)

Print these entries for `~/.aws/config`, one block per Stage, with `<prefix>-<project-id>` and the Stage name filled in. The profile name must equal the `PROFILE` line of the Stage file in step 4.

```ini
[profile <prefix>-<project-id>-test-agent]
source_profile = <your-profile>
role_arn = arn:aws:iam::<account-id>:role/<prefix>-<project-id>-test-AgentReadOnly
role_session_name = agent-<you>
region = <aws-region>
```

`role_session_name` is required. The role's trust policy allows `sts:AssumeRole` only when the session name matches `agent-*`, so a profile without it fails to assume the role. Say so, because the failure message does not name the cause.

For a CodeCommit source, print a git profile too. The git role has the same session-name condition, so it needs `role_session_name = agent-<you>` as well:

```ini
[profile <prefix>-<project-id>-git-agent]
source_profile = <your-profile>
role_arn = arn:aws:iam::<account-id>:role/<prefix>-<project-id>-AgentGit
role_session_name = agent-<you>
region = <aws-region>
```

For the git profile, tell the owner to set the credential helper in this repository only (not in the global git configuration), so that pushes use the role:

```bash
git config --local credential.helper '!aws codecommit credential-helper --profile <prefix>-<project-id>-git-agent $@'
git config --local credential.UseHttpPath true
```

The remote URL must be the HTTPS clone URL of the repository. Pushes from the owner's own shell use the same configuration, so the owner may prefer a second clone for the agent.

### 10. Run the preflight and map each STOP

Run `.kiro/agent-deploy/ad local preflight` (tool timeout 600000 ms). It reads no Stage file value into the output and prints one `ok`, `WARN`, or `STOP` line for each finding. Copy the report into the chat. Then, for each `STOP` line, name the step that fixes it, using the table. Stop at the first run that prints no `STOP`. Do not fix a `STOP` yourself unless the step is one this skill performs (steps 1 to 3).

| The `STOP` text begins or contains | Cause | Fix |
|------------------------------------|-------|-----|
| A Manifest pointer (such as `/stages/test/branch`), or a kit major mismatch | The Manifest breaks the schema, or `kit` names another major version | Step 3.1, using the pointer. `STOP` lines of this kind end the preflight early |
| `tools <name> missing`, `version not readable`, or `is older than` | A command the kit runs is missing or old (`bash` 4.4, `node` 20, `aws` 2) | The owner installs or updates it. `local selftest` lists the commands |
| `<file> not found`, `is not a regular file`, `could not be read` | The Stage file does not exist | Step 4 |
| `<file> mode ... allows group or other access` | The Stage file mode is too open | The owner runs `chmod 600 <file>` |
| `<file> is not ignored by git` | `.gitignore` lacks the Stage file | Step 3.4 |
| `<file> line <n> is not allowed` | A Stage file line holds `export`, `$(`, a backtick, `${`, an unquoted `;`, or is not `NAME=value` | Step 4 (the rules list) |
| `<file> <NAME> is not defined` | A required identifier or secret is missing | Step 4 |
| `<file> <NAME> is not an allowed SSM path`, or `path is for deployed applications` | The secret path is outside `ssmRoots`, or has a `TEST` or `PROD` segment | Steps 2 and 5 |
| `<file> <NAME> is assigned to another stage` | The Stage file holds a secret the Manifest assigns only to another Stage | Remove the line (step 4) |
| `agent environment holds <NAME>` | The agent's shell has a Manifest variable set | The owner removes it from the shell or from Kiro's environment, then restarts the session |
| `rule snippet not installed`, `rule snippet: <n> lines missing`, `rule snippet missing allow ...` or `missing deny ...` | The permission file lacks the block, or an older block | Step 6 |
| `hook file ... missing or not valid JSON`, `hook file does not run ...` | The hook file is missing or wrong | Step 3.3 |
| `refs ...; not on <devBranch>` | The checked-out branch is not the dev branch | The owner checks out the dev branch |
| `<stage> account check: ...` or `<stage> stage setup: ...` | The profile cannot assume the role, names another account than `ACCOUNT_ID`, or the Stage pre-checks failed | Steps 7 and 9 (the profile, `role_session_name`, and the role ARN), then step 4 (`ACCOUNT_ID`, `STAGE_ID`) |
| `<stage> names: missing <name>` | A derived resource does not exist: wrong `templates` or names in the Manifest, or the stack is not deployed | Step 2 for the templates, or the owner deploys the stack. A Stage file override is a last resort |
| `<stage> probe: <service> <operation>: <reason>` | The role lacks a read action | Step 7: the administrator checks the deployed `agent-access` stack |
| `<stage> probe: <action> allowed` | The identity can make an AWS write | Stop. Make no further call. The administrator removes the extra permission (the profile may point at the owner's role) |
| `<stage> identity: not reported` | The probe could not show that the identity is the read-only role | Steps 7 and 9 |
| `<stage> secrets: ...` or `secret <NAME> unavailable (<code>)` | A secret parameter is missing in SSM, is not a `SecureString`, or the role cannot read it | Step 5 for a missing or wrong-type parameter, step 7 for `AccessDenied` (the `SsmRoot` parameter) |
| `<stage> templates: ...` | The stack's template version differs from the Manifest's `templates` (a different major version is a `STOP`, a different minor version a `WARN`) | Step 2 (the template versions), or the owner updates the stack |
| `extensions ...` | An Extension named in the Manifest is missing or not allowed | Remove it from the Manifest, or fix the file |

A `WARN: <stage> identity: owner profile (transition mode)` is expected until the owner changes the profile to the agent role, and does not stop a read-only Run. A `WARN` for `hook mode observe` is expected until the owner switches the hook to `enforce`, which the owner does after the first Run proves the hook.

After a clean preflight, report: the files written, the owner steps still open (steps 4 to 9), and that the hook is in `observe` mode. Then point the user to the `agent-deploy` skill.

## Related files

- [manifest.schema.json](../agent-deploy/references/manifest.schema.json): every Manifest key
- [stage.env.example](../agent-deploy/references/stage.env.example): the Stage-file lines
- [rules-snippet.md](../agent-deploy/references/rules-snippet.md): the permission rules `local rules` prints
- [agent-access.yml](../agent-deploy/templates/agent-access.yml): the agent roles template
- [agent-run-policy.md](../agent-deploy/references/agent-run-policy.md): what the agent may do once setup is done
