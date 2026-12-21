# Agent access roles

This page is for administrators who deploy and maintain the AWS roles that agents use with the `agent-deploy` kit. The kit lets an agent follow a pipeline and read logs, stack state, and alarms on the `test` and `beta` stages. The roles in this page give the agent that read access and nothing else. How developers use the kit is in [Agent-run deploys](../developer/agent-run-deploys.md).

The template is [`agent-access.yml`](../../.kiro/skills/agent-deploy/templates/agent-access.yml). It is a project-level stack. No pipeline deploys it, and the application stack does not include it.

## What the template creates

| Resource | Created when | Name |
|----------|--------------|------|
| Read-only role, one for each value of `AgentStageIds` | Always | `<Prefix>-<ProjectId>-<StageId>-AgentReadOnly` |
| Git role | `SourceType` is `codecommit` | `<Prefix>-<ProjectId>-AgentGit` |

The template uses `Transform: AWS::LanguageExtensions` and `Fn::ForEach` to make one role for each StageId. It uses no AWS managed policy. Every policy is written out in the template.

## Deploy the stack

Deploy the stack once for each Prefix and ProjectId, as `<Prefix>-<ProjectId>-agent-access`, through your organization's Atlantis SAM configuration scripts, so the usual tags and naming apply. Do not deploy it by hand in the console. The agent cannot change this stack.

### Parameters

| Parameter | Default | What to give |
|-----------|---------|--------------|
| `Prefix` | none | The project's Atlantis Prefix: 2 to 8 lowercase letters, digits, or hyphens, starting with a letter |
| `ProjectId` | none | The project's Atlantis ProjectId: 2 to 26 lowercase letters, digits, or hyphens, starting with a letter |
| `AgentStageIds` | `test,beta` | The StageIds that get a role. Never the prod StageId |
| `ProdStageIdPattern` | `prod` | The prod StageId. Every action on resources named `<Prefix>-<ProjectId>-<this>-*` is denied |
| `AgentPrincipalArns` | none | The ARNs of the specific IAM users or roles (for example SSO roles) that may assume the agent roles. Never an account root |
| `SsmRoot` | `DEV` | The one top-level Parameter Store segment the agent may read, without slashes. Never `TEST` or `PROD` |
| `SourceType` | none | `codecommit` or `github` |
| `RepositoryName` | empty | The CodeCommit repository name. Required when `SourceType` is `codecommit` |

The template refuses a deploy in these cases (CloudFormation Rules):

- `SsmRoot` is `TEST` or `PROD`, in any of the letter cases listed in the Rule.
- `AgentStageIds` contains `ProdStageIdPattern`.
- `SourceType` is `codecommit` and `RepositoryName` is empty.

### Deploy checks

- **Capabilities.** The roles have fixed names, so the deploy needs `CAPABILITY_NAMED_IAM`. The AWS documentation read for this spec does not say whether the transform also needs `CAPABILITY_AUTO_EXPAND`. Add it only if the change set asks for it, and tell the owner, who records the error text.
- **SAM CLI version.** `Fn::ForEach` needs a SAM CLI that reads the transform. The SAM documentation reports support from SAM CLI 1.160.0, while the CloudFormation page still says the SAM CLI does not support it. If the deploy fails while reading the template, update the SAM CLI.
- **A stack with no StageId.** Confirm that your configuration scripts can deploy a stack that has a Prefix and a ProjectId and no StageId. If they cannot, deploy it through the scripts' generic template path, or as a service-role stack. The first deploy proves this.
- **Updates.** When `AgentStageIds` changes, give the template again. Do not use `--use-previous-template`, because the transform turns parameter values into literals.

The first deploy in a project is the proof of the three checks above. The kit's test suite reads the template as YAML and checks its statements, and it does not run it in CloudFormation.

### After the deploy

The stack outputs one ARN for each role: `AgentReadOnlyRoleArn<StageId>` for each Stage and `AgentGitRoleArn` for CodeCommit. Give the ARNs to the developer who adds the [profile entries](#profile-entries). Do not put them in the repository.

## What the roles may do

Each `AgentReadOnly` role has one inline policy, `AgentRead`, with only read actions. Resources are scoped to names that start `<Prefix>-<ProjectId>-<StageId>-` where the action supports it.

| Service | Actions | Resource |
|---------|---------|----------|
| CodePipeline | `ListPipelineExecutions`, `GetPipelineExecution`, `GetPipelineState`, `ListActionExecutions` | Pipelines of the Stage |
| CodeBuild | `BatchGetBuilds`, `BatchGetProjects` | Projects of the Stage |
| CloudWatch Logs | `FilterLogEvents`, `DescribeLogStreams` | Log groups under `/aws/codebuild/` and `/aws/lambda/` for the Stage |
| CloudFormation | `DescribeStacks`, `DescribeStackResource`, `DescribeStackResources`, `DescribeStackEvents` | Stacks of the Stage. A call without a stack name is denied |
| CloudFormation | `DescribeStacks` | The shared storage stack `<Prefix>-<ProjectId>-storage`, which has no StageId |
| CloudWatch | `DescribeAlarms`, `DescribeAlarmHistory` | Alarms of the Stage, named one by one. A query by name prefix or without names is denied, because CloudWatch checks it against every alarm (`alarm:*`) |
| CodeDeploy | `GetDeploymentGroup`, `ListDeployments`, `GetDeployment` | Deployment groups of the Stage |
| Lambda | `GetFunctionConfiguration` | Functions of the Stage |
| Systems Manager | `GetParameter` | Parameters under `/<SsmRoot>/` |
| KMS | `Decrypt` | Any key, with conditions: the call must come through Systems Manager, and the encryption context must name a parameter under `/<SsmRoot>/` |
| IAM | `SimulatePrincipalPolicy` | The role itself. The kit uses it to prove the role cannot write |
| CloudWatch Logs, CloudWatch | `logs:DescribeLogGroups`, `cloudwatch:GetMetricStatistics` | `"*"`. See the limits below |
| STS | `GetCallerIdentity` | Needs no policy statement |

The git role, which exists only for a CodeCommit source, may `GitPull` and `GitPush` on the one repository. It is denied `GitPush` unless every reference is `refs/heads/dev`, `refs/heads/test`, or `refs/heads/beta`.

## What the roles may not do

Each read-only role carries explicit denies. A deny wins over every allow, including a policy someone attaches to the role later.

| Deny | Effect |
|------|--------|
| `DenyOutsideAllowlist` (`NotAction`) | Every action not in the table above is denied. No write verb is allowed anywhere |
| `DenyProd` | Every action on resources whose names match the prod StageId pattern |
| `DenyDeployedParameters` | `ssm:GetParameter*` on the `TEST` and `PROD` parameter trees, at the top level and under any one prefix |
| `DenyPathQueries` | `ssm:GetParametersByPath` on every resource, because Parameter Store authorizes it against the requested path and not against the parameters it returns |
| `DenyDeployedDecrypt` | `kms:Decrypt` when the encryption context names a `TEST` or `PROD` parameter |

The Atlantis `TEST` and `PROD` parameter trees belong to deployed applications. The agent reads only the `DEV` tree, and only for a Secret that a Stage file names.

### Limits that remain

- `logs:DescribeLogGroups` lists the log group names of every stage, including prod, because the action takes no resource ARN that `DenyProd` can match. It returns names only.
- `cloudwatch:GetMetricStatistics` reads metric values in any namespace, for the same reason.
- `kms:Decrypt` is allowed on any key, bounded by the Systems Manager condition and the `SsmRoot` encryption context. The template does not know the key behind the parameters. If the parameters use a customer managed key, that key's policy must also allow the role.
- A person on the trusted principal list can assume the role from any machine. The session name below identifies the person. The roles do not stop a trusted person from reading what the role may read.
- A wildcard in `AgentStageIds` fails the deploy, because IAM rejects `*`, `?`, and `/` in a role name.

Each of these actions is read-only. The kit's `probe` operation checks with `iam:SimulatePrincipalPolicy` that the identity cannot make the write calls, and `local preflight` runs it for each Stage.

## Session name requirement

The trust policy of each role, and of the git role, allows `sts:AssumeRole` for the listed principals only when `sts:RoleSessionName` matches `agent-*`. A profile without a session name fails to assume the role, and the error does not name the cause. Each profile must set `role_session_name = agent-<user>`. The session name appears in the role's assumed-role identity, so it ties activity to a person.

## Profile entries

The person who runs the agent adds these entries to `~/.aws/config`, once for each Stage, with the role ARN from the stack outputs. The profile name must equal the `PROFILE` line of that Stage's file.

```ini
[profile <agent-profile-for-stage>]
source_profile = <your-profile>
role_arn = <AgentReadOnlyRoleArn output for the stage>
role_session_name = agent-<user>
region = <aws-region>
```

For a CodeCommit source, add a git profile with the `AgentGitRoleArn` output and the same `role_session_name` line. The setup skill ([step 9](../../.kiro/skills/agent-deploy-setup/SKILL.md)) shows the credential helper settings for this repository only. They are not confirmed against the CodeCommit documentation, and the first push through the git role proves them.

Until the profiles exist, a Stage runs in [Transition mode](../developer/agent-run-deploys.md#transition-mode) with an owner profile, and `local preflight` warns about it.

## GitHub sources

For a `github` source the template creates no git role. Give the agent the same limits in GitHub:

1. A branch ruleset that targets `main` and restricts creation, updates, and deletion, blocks force pushes, and requires a pull request. The bypass list holds only the owner. The agent's account is not on it and is not a repository administrator.
2. A fine-grained token for the agent's account, with an expiry date, limited to this one repository, with Contents set to read and write and no other permission. Keep it in the git credential store of the person's machine, never in the repository.

The branches `dev`, `test`, and `beta` stay open to the token, because the pipelines run from them.

## Review and audit

- Review `AgentPrincipalArns` when people join or leave. Removing a principal and updating the stack ends their access.
- Search CloudTrail for sessions named `agent-*` to see what the agent roles did.
- After an update to the template, run `local preflight` and `<stage> probe` from a project to confirm that each read works and no write is allowed.

## Remove the roles

1. Delete the stack `<Prefix>-<ProjectId>-agent-access` the way your organization deletes other stacks it deployed with the SAM configuration scripts. The stack holds only the roles, so deleting it removes nothing else.
2. Remove the profile entries from each user's `~/.aws/config`.
3. Remove or replace the git credential settings that name the git role.

After removal, `local preflight` reports a `STOP` for each Stage whose profile can no longer assume a role. To keep running read-only checks, point `PROFILE` at an owner profile and accept [Transition mode](../developer/agent-run-deploys.md#transition-mode), or deploy the stack again.

## Related documentation

- [Agent-run deploys](../developer/agent-run-deploys.md): how developers and agents use the kit
- [Setup skill](../../.kiro/skills/agent-deploy-setup/SKILL.md): the project setup steps, including this deploy
- [Deployment guide](deployment/README.md): how the Atlantis stacks are deployed
