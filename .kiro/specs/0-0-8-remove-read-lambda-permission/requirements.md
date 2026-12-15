# Requirements Document

## Introduction

**API Gateway can no longer invoke the Read function's unqualified ARN (`$LATEST`).** `ReadLambdaPermission` granted that invoke for every method and path of the REST API. Nothing has used it since v0.0.7 moved the `/mcp/v1` integration to the `live` alias, and it was kept one release only so the integration URI could be reverted safely. This feature deletes it from `template.yml`, adds a guard assertion so an unqualified grant for an aliased function cannot return unnoticed, updates the developer documentation, the changelog, and `TODO.md`, and writes read-only checks for the owner to run on `test`, `beta`, and `prod` after each deploy.

See [SPEC.md](SPEC.md) for the intent and [PLAN.md](PLAN.md) for the evidence, the review, and the locked Decisions 1 to 9 (PLAN.md Section 9). PLAN.md is the source of truth where the two differ.

### Guiding constraints

1. **One resource out, nothing else in the template changes.** The `/mcp/v1` integration, the SAM-generated alias permission, `AuthLambdaPermission`, the alarms, and the OpenAPI spec are untouched (Decisions 2 and 3).
2. **The agent makes no AWS call and pushes no branch.** Deployment goes through the pipeline. The owner runs the stage checks (Decision 8).
3. **Existing conventions.** `AGENTS.md` sections 3.3 and 9, the Jest binary called directly from a shell and never `npm test` from inside a test, `>!` security comments, 2-space indentation, `npm run lint` with no warnings, the Markdown documentation standards, and the application changelog convention.

### Decisions carried forward from PLAN.md

| # | Decision | Requirements |
|---|----------|--------------|
| 1 | Delete `ReadLambdaPermission` in v0.0.8 | 1 |
| 2 | The integration stays on the alias; the SAM-generated permission stays the only Read grant | 1, 2 |
| 3 | No change to `AuthLambdaPermission`, the alarms, the OpenAPI spec, or upstream templates | 1, 7 |
| 4 | Keep the 0-0-7 explanatory comment in `template.yml`; drop only the temporary note | 1 |
| 5 | Do not edit the released v0.0.7 changelog entry | 4 |
| 6 | Guard assertion T7 in `openapi-integration-targets.test.js` | 2, 5 |
| 7 | Changelog entry under **Security**, two sentences, no severity claim | 4 |
| 8 | Read-only owner checks on `test`, `beta`, and `prod` in `VERIFICATION.md`; the agent runs no AWS command and pushes no branch | 6, 7 |
| 9 | `AuthLambdaPermission` narrowing is a spin-off candidate only; no issue or TODO line is created | 7 |

### Differences from PLAN.md

None. On `dev` at `f8f58c9` on 2026-12-15, the cited lines match the plan: the comment block at `template.yml:2143-2153`, `ReadLambdaPermission` at `:2154-2160`, `McpV1Post` at `:984`, `AuthLambdaPermission` at `:1334`, the alias integration at `template-openapi-spec.yml:65`, and the paragraphs at `docs/developer/gradual-deployment.md:145` and `:147`.

### Additions beyond PLAN.md

- **What T7 treats as an unqualified reference** is spelled out in Requirement 2.2, including the function's literal name, so that a grant written by name instead of logical ID is also caught.
- **`get-policy` with no statements.** The Lambda `GetPolicy` API returns `ResourceNotFoundException` when the requested resource does not exist ([GetPolicy errors](https://docs.aws.amazon.com/lambda/latest/api/API_GetPolicy.html)). After the removal, the unqualified function may have no policy left, so Requirement 6.3 accepts that error as a pass. This is not confirmed against a live function and is recorded as such.
- **Other documents checked, not edited.** `ARCHITECTURE.md`, `DEPLOYMENT.md`, `README.md`, `docs/admin-ops`, and `docs/end-user` do not describe the grant. `docs/admin-ops/deployment/README.md:81-83` describes the v0.0.7 migration historically and stays accurate (Requirement 3.4).

## Glossary

- **System**: this feature as a whole: the template change, the guard assertion, the documentation, changelog, and TODO updates, and `VERIFICATION.md`.
- **Template**: `application-infrastructure/template.yml`.
- **Unqualified grant**: the `ReadLambdaPermission` resource (`AWS::Lambda::Permission`, `FunctionName` `!Sub "${ReadLambdaFunction}"`, principal `apigateway.amazonaws.com`, `SourceArn` `arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${WebApi}/*`).
- **Temporary note**: the three comment lines directly above the Unqualified grant, starting "Unused since the integration moved to the alias" (`template.yml:2151-2153`).
- **Alias explanation**: the comment block at `template.yml:2143-2150`, from the header `# -- Lambda permissions allowing API Gateway to Execute Read Lambda --` through the line ending `.kiro/steering/openapi-spec-sync.md.`
- **Alias permission**: the `AWS::Lambda::Permission` that SAM generates from the Read function's `McpV1Post` event (`ReadLambdaFunctionMcpV1PostPermissionStage`), on the `live` alias, scoped to `POST /mcp/v1`.
- **Guard file**: `application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js`.
- **Read function package**: `application-infrastructure/src/lambda/read-function/`.
- **Aliased functions**: the `ALIASED_FUNCTIONS` list in the Guard file (today `ReadLambdaFunction`).
- **Gradual deployment page**: `docs/developer/gradual-deployment.md`.
- **Record**: `VERIFICATION.md` in this spec directory.
- **Owner**: the repository owner, who pushes branches and runs the stage checks. **Implementing agent**: the agent that executes `tasks.md`.

## Requirements

### Requirement 1: Remove the Unqualified grant

**User Story:** As an operator, I want the Read function to have no API Gateway invoke grant on `$LATEST`, so that no route of the API can reach code that CodeDeploy does not shift or roll back.

#### Acceptance Criteria

1. THE System SHALL delete the Unqualified grant resource from the Template.
2. THE System SHALL delete the Temporary note.
3. THE System SHALL keep the Alias explanation's content: the integration invokes the `live` alias, SAM generates the Alias permission from `McpV1Post` scoped to `POST /mcp/v1`, no hand-written permission is needed, and the departure from `atlantis-multi-resource-src.md` is recorded in `openapi-spec-sync.md`. Its `>!` lines SHALL stay `>!` lines.
4. THE System SHALL change the Alias explanation's header line so that it no longer reads as the heading of a section that holds permission resources, for example `# -- API Gateway invoke permission for the Read function: generated by SAM (see below) --`. The block SHALL stay directly above `ReadLambdaLogGroup`.
5. WHEN the change is complete, THE Template SHALL contain no occurrence of the string `ReadLambdaPermission`.
6. THE System SHALL NOT change any other resource, parameter, condition, or output in the Template, and SHALL NOT change `application-infrastructure/template-openapi-spec.yml`.
7. WHEN the Template is parsed with the Guard file's CloudFormation schema, THE parse SHALL succeed, and tests T1 to T6 in the Guard file SHALL pass unchanged.

### Requirement 2: Guard assertion T7

**User Story:** As a maintainer, I want the Build stage to fail if an unqualified invoke grant for an aliased function is added back, so that the 0-0-7 rule cannot regress unnoticed.

#### Acceptance Criteria

1. THE System SHALL add a test named `T7: no Lambda permission targets an aliased function without a qualifier` to the Guard file, in a new `describe` block named `Template Lambda permissions`, and SHALL add T7 to the file's header list of assertions.
2. FOR EACH resource in the Template with `Type` `AWS::Lambda::Permission`, and FOR EACH function in Aliased functions, T7 SHALL record a violation WHEN the resource's `FunctionName` is an unqualified reference to that function. An unqualified reference is any of these, after the Guard file's schema has loaded the tag's value:
   1. a string equal to the function's logical ID (`!Ref ReadLambdaFunction`);
   2. a string equal to `${<LogicalId>}` or `${<LogicalId>.Arn}` (`!Sub`);
   3. a string equal to `<LogicalId>.Arn`, or a two-item sequence `[<LogicalId>, Arn]` (`!GetAtt`);
   4. the long forms of 1 to 3 (`{ Ref: ... }`, `{ 'Fn::Sub': ... }`, `{ 'Fn::GetAtt': ... }`), including `Fn::Sub` with a two-item sequence whose first item matches 2;
   5. a string equal to the function's own `FunctionName` value in the Template (today `${Prefix}-${ProjectId}-${StageId}-ReadFunction`), under `!Sub` or `Fn::Sub`.
3. T7 SHALL NOT record a violation for a `FunctionName` that ends in a qualifier, meaning a string that matches 2 or 5 followed by `:` and one or more characters, or for `${<LogicalId>.Alias}`.
4. WHEN T7 records a violation, THE failure message SHALL name the permission's logical ID, the function, and the found `FunctionName`, and SHALL point to the `Integration Targets and Lambda Permissions` section of `.kiro/steering/openapi-spec-sync.md`.
5. T7 SHALL pass WHEN the Template has no `AWS::Lambda::Permission` resource that matches criterion 2, including WHEN the Template has no such resource for any Aliased function.
6. T7 SHALL read files only and SHALL use the parsing helpers and constants already in the Guard file. It SHALL add no dependency to the Read function package.
7. THE System SHALL add a `>!` comment above T7 that says it prevents an invoke grant on `$LATEST`, which CodeDeploy does not shift or roll back.

### Requirement 3: Documentation

**User Story:** As a developer, I want the gradual deployment page to describe the permissions as they are, so that I do not look for a grant that no longer exists or remove the SAM permission by mistake.

#### Acceptance Criteria

1. THE System SHALL rewrite the paragraph at Gradual deployment page `:145` so that it says: the Read function has no hand-written permission, `ReadLambdaPermissionLive` was removed in v0.0.7, and `ReadLambdaPermission` (the unqualified grant) was removed in v0.0.8. The words "temporary revert safety net" and "scheduled for removal" SHALL NOT remain.
2. THE System SHALL add one sentence to the Gradual deployment page saying that reverting the `/mcp/v1` integration URI to the unqualified ARN requires deploying an unqualified permission first, in an earlier deploy, and that T7 will then fail until the Guard file is changed.
3. THE System SHALL update the sentence at Gradual deployment page `:147` so that it names the places the deviation is now recorded: the Alias explanation in the Template, the steering section, and the page itself. The sentence SHALL NOT mention a comment "above `ReadLambdaPermission`".
4. THE System SHALL NOT edit `ARCHITECTURE.md`, `DEPLOYMENT.md`, `README.md`, `docs/admin-ops`, or `docs/end-user`. THE implementing agent SHALL confirm, by searching each for `ReadLambdaPermission` and `unqualified`, that none describes the Unqualified grant as present, and SHALL record the search and its result in the Record.
5. THE System SHALL NOT edit `.kiro/steering/atlantis-multi-resource-src.md`. IF `.kiro/steering/openapi-spec-sync.md` mentions the Unqualified grant, THEN THE System SHALL update that mention; otherwise it SHALL leave the file unchanged.
6. Every link added or changed SHALL resolve to an existing file.

### Requirement 4: Changelog and TODO

**User Story:** As an operator who deploys a release, I want the changelog to say what changed in the resource policy, so that I know nothing I rely on is affected.

#### Acceptance Criteria

1. THE implementing agent SHALL repeat the version lookup from `changelog-convention-application.md` in the final task. IF the newest heading is not `## v0.0.8 (unreleased)`, THEN THE agent SHALL stop and ask the owner.
2. THE System SHALL add one entry under `### Security` in the `v0.0.8 (unreleased)` section whose bold title starts with the backticked component name `template.yml` followed by a colon, and ends with `[Spec: 0-0-8-remove-read-lambda-permission](.kiro/specs/0-0-8-remove-read-lambda-permission/)`.
3. THE entry SHALL say, in at most two sentences before the spec link: API Gateway can no longer invoke the Read function's unqualified ARN, because the unused `ReadLambdaPermission` grant for every method and path of the API was removed; requests to `/mcp/v1` go through the `live` alias and are not affected; it affects v0.0.1 through v0.0.7; and no action is needed. IT SHALL NOT claim a severity or describe an exploit.
4. THE entry SHALL be grouped with the existing `template.yml` Security entry.
5. THE System SHALL NOT edit any dated section of `CHANGELOG.md`, including the v0.0.7 line that schedules this removal, and SHALL NOT edit the intro text under any heading.
6. THE System SHALL tick the `TODO.md` item "Remove `ReadLambdaPermission` (unqualified grant) …" and make its first words a link to `.kiro/specs/0-0-8-remove-read-lambda-permission/SPEC.md`, keeping the rest of the line. No other `TODO.md` line SHALL change.

### Requirement 5: Local validation

**User Story:** As a maintainer, I want proof that the guard assertion catches the grant and that the Build stage gates pass, so that the change is safe to push.

#### Acceptance Criteria

1. BEFORE the Template is edited, THE implementing agent SHALL run the Guard file with the Jest binary directly, under `timeout`, from the Read function package, and SHALL record in the Record that T7 fails and names `ReadLambdaPermission`, and that T1 to T6 pass.
2. AFTER the Template is edited, THE implementing agent SHALL run the Guard file the same way and SHALL record that T1 to T7 pass.
3. THE implementing agent SHALL test criteria 2.2 and 2.3 with in-memory fixtures in the Guard file, not by editing the Template: one fixture for each unqualified form in 2.2 (each fails T7's check) and one each for `${ReadLambdaFunction}:live`, `${ReadLambdaFunction.Arn}:live`, `${ReadLambdaFunction.Alias}`, and a `FunctionName` of `!Ref AuthLambdaFunction` (each passes). The fixtures SHALL call the same check function T7 uses.
4. THE implementing agent SHALL run `npm run lint` and `NODE_ENV=test npm test` in the Read function package from a shell, both with no errors and no warnings, and SHALL record the suite and test counts.
5. THE implementing agent SHALL check for running Jest processes before and after each run, and SHALL record that none were left.
6. THE implementing agent SHALL run `git diff --stat` and SHALL record that only this spec's files changed: the Template, the Guard file, the Gradual deployment page, `CHANGELOG.md`, `TODO.md`, and files in this spec directory.

### Requirement 6: Stage verification by the owner

**User Story:** As the owner, I want a short list of read-only commands per stage, so that I can confirm the deployed policy matches the template and the API still answers.

#### Acceptance Criteria

1. THE System SHALL write a `Stage checks` section in the Record with one subsection each for `test`, `beta`, and `prod`, in that order, to be run after that stage's pipeline deploy of this change succeeds.
2. EACH subsection SHALL list these read-only commands, with the function name written as `"${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction"` and the region and profile as variables the owner sets, and no account ID, API ID, or key written in the Record:
   1. `aws lambda get-policy --function-name <name>` (the unqualified function);
   2. `aws lambda get-policy --function-name <name> --qualifier live`;
   3. one `POST` to the stage's `/mcp/v1` endpoint with the JSON-RPC request `{"jsonrpc":"2.0","id":1,"method":"server/discover"}`, with no API key, printing only the HTTP status code. `server/discover` needs no prior request and no key (`docs/end-user/supported-protocol-revisions.md`, "Connecting with a modern client").
3. THE expected results SHALL be: for command 1, no statement whose `Sid` contains `ReadLambdaPermission-` (CloudFormation writes it as `<stack>-ReadLambdaPermission-<suffix>`, see 0-0-7 VERIFICATION.md), where a `ResourceNotFoundException` also passes (see "Additions beyond PLAN.md"); for command 2, a statement with principal `apigateway.amazonaws.com` whose `AWS:SourceArn` ends in `/POST/mcp/v1`; for command 3, HTTP 200.
4. EACH subsection SHALL have a result line per command for the owner to fill in, with the date and the deployed commit, and SHALL ask the owner to record only whether each expected statement is present, not the policy text.
5. IF a check fails, THE Record SHALL tell the owner to stop promotion to the next stage and to revert the commit through the pipeline. It SHALL NOT suggest a console change or a manual `add-permission`.

### Requirement 7: Scope limits

**User Story:** As the owner, I want this change to stay small, so that it can ship in v0.0.8 with little review effort.

#### Acceptance Criteria

1. THE System SHALL NOT change `AuthLambdaPermission`, any alarm, the deployment preference, the OpenAPI spec, any Lambda source file, any `package.json` or lockfile, or the buildspec.
2. THE System SHALL NOT create an issue, spec, or `TODO.md` line for the `AuthLambdaPermission` narrowing (Decision 9).
3. THE implementing agent SHALL NOT run any AWS CLI command, send any request to a deployed stage, commit, or push. It SHALL leave the changes uncommitted for the owner.
4. THE System SHALL NOT edit Atlantis platform templates or upstream-managed steering.
