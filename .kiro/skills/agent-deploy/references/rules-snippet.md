# Rule snippet

The permission rules the kit expects in the workspace permission file of a project. Kiro does not read permission rules from a repository or a skill, and an agent cannot write the file, so a person adds the block once per project (Requirement 14).

`local rules` prints this block from the project's Manifest. The block below is its output for this repository's Manifest (design.md Section 22: pushRemote `origin`, devBranch `dev`, Stages `test` and `beta`, `neverTouchRemotes` `github`). A kit test (`tests/rules.jest.mjs`) compares this text with the output of `buildRulesSnippet`, so a change to the rules fails the test until this file is updated.

```text
target: ~/.kiro/workspace-roots/<hash>/permissions.yaml
Add this block under rules: in that file. Agents cannot write it.
  - capability: shell
    effect: allow
    match:
      - ".kiro/agent-deploy/ad local *"
      - ".kiro/agent-deploy/ad test *"
      - ".kiro/agent-deploy/ad beta *"
      - "git push origin dev"
      - "git push origin dev:test"
      - "git push origin *:refs/heads/beta"
  - capability: shell
    effect: deny
    match:
      - "git push *main*"
      - "git push *--force*"
      - "git push * -f*"
      - "git push * +*"
      - "git push *--mirror*"
      - "git push *--delete*"
      - "git push *--all*"
      - "git push origin :*"
      - "git push github *"
      - "git rebase *"
      - "git reset *--hard*"
      - "git commit --amend*"
      - ". ./.env-*"
      - "source *.env-*"
      - "cat *.env-*"
      - "head *.env-*"
      - "tail *.env-*"
      - "grep *.env-*"
      - "sed *.env-*"
      - "awk *.env-*"
      - "cut *.env-*"
      - "sort *.env-*"
      - "diff *.env-*"
      - "env"
      - "printenv"
      - "printenv *"
      - "aws ssm *"
      - "aws secretsmanager *"
      # no AWS write, also after a drill stop
      - "aws *start-pipeline-execution*"
      - "aws *retry-stage-execution*"
      - "aws *stop-pipeline-execution*"
      - "aws *set-alarm-state*"
      - "aws *stop-deployment*"
      - "aws *create-deployment*"
      - "aws *delete-stack*"
      - "aws *update-stack*"
      - "aws *create-stack*"
      - "aws *execute-change-set*"
      - "aws *continue-update-rollback*"
      - "aws *cancel-update-stack*"
      - "aws cloudformation deploy*"
      - "aws *update-distribution*"
      - "aws *create-invalidation*"
      # no SSM, Secrets Manager, or Cognito
      - "aws ssm get-parameter*"
      - "aws secretsmanager get-secret-value*"
      - "aws cognito-idp *"
      # a later stage is reached only from the one before it
      - "git push * dev:beta*"
      - "git push * HEAD:beta*"
```

## Reading the block

- The first line names the target file. Kiro chooses the `<hash>` folder, and the hash is not documented. `local rules` ends with one `candidate:` line for each `permissions.yaml` it finds under `~/.kiro/workspace-roots/` (folder names only), or `candidates: none found`.
- The block starts at the first `- capability:` line. Paste the lines from there on under the `rules:` key of the file, keeping the two-space indent.
- Allow rules: the Shim for `local` and for each Stage, `git push <pushRemote> <devBranch>`, `git push <pushRemote> <devBranch>:<first Stage's branch>`, and `git push <pushRemote> *:refs/heads/<branch>` for each later Stage.
- Deny rules: protected pushes and history rewrites, a push to each `neverTouchRemotes` remote, reading or sourcing a Stage file, `env` and `printenv`, `aws ssm` and `aws secretsmanager`, the AWS write list, and a push of the dev branch or `HEAD` to a later Stage's branch.
- The AWS write list is the deny list of the reference application's `AGENT-DEPLOY.md` (lines 276 to 298). `rules.mjs` holds it as a table.
- `local preflight` (check 5) reads the permission files and prints a `STOP` for each rule of this block that is missing. It never writes them.
