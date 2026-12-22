# Report to the Atlantis project: starter pattern bypasses gradual deployment, and the permission-pair convention is redundant

> **Status**: Locked on 2026-12-21. No open questions.
> **Issue**: [ISSUE.md](ISSUE.md)
> **Reviewed against**: `dev` at `dc015ca` on 2026-12-21. Upstream checked the same day by read-only shallow HTTPS clones into a temporary directory (deleted afterwards): `atlantis-starter-02-apigw-lambda-cache-data-nodejs` at `aca0f35` (tag `v0.0.49`, 2026-12-09), `atlantis-starter-00-basic-apigw-lambda-nodejs` at `fdeb1ae` (2026-12-10), `atlantis-starter-01-basic-apigw-lambda-py` at `e584eda` (2026-12-10), and `atlantis-cfn-template-repo-for-serverless-deployments` at `70d3789` (2026-12-18).
> **Second pass (2026-12-21)**: Q1 to Q6 answered A (all recommendations) and moved to Decisions 1 to 6. Sections 4 to 8 updated. `TODO.md` references now name the entries instead of line numbers, because `TODO.md` has uncommitted edits. New Q7 asks for the disposition of the one spin-off, which the plan needs before it can lock.
> **Third pass (2026-12-21)**: Q7 answered A (the recommendation) and moved to Decision 7. The `pending Q7` markers in sections 6 and 7 are resolved, step 2 now also checks that the permalinks resolve on GitHub, and the plan is locked.

## 1. Summary

The deliverable is a report, not a code change. `ISSUE.md` is the draft of a report to the Atlantis project (GitHub org `63Klabs`) about patterns in its starter, steering, and network template that this repository found while fixing its own gradual deployment. Every upstream claim still holds against the current upstream code. Two parts of the draft are out of date or mis-cited: this repository has since removed the unqualified `ReadLambdaPermission` as well (v0.0.8, deployed to all three stages), and the "14 days" figure comes from the 0-0-7 issue, not from the VERIFICATION baseline it links to. The draft also covers two upstream repositories (the starter and the template repository) while it reads as one issue, and it links to evidence by relative paths that do not resolve outside this repository. The approach (Decisions 1 to 7): revise the text, file two issues (the starter, with all starter, steering, and rollout findings; the network template), put no account or API identifiers in the bodies, link evidence by permalink, have the agent file each after the owner approves its final body, and record the issue URLs back here. The local deviation notes stay until upstream responds, and a `TODO.md` line under 0-0-9 tracks their removal.

## 2. Assessment of the issue

| # | Claim | Verdict | Evidence |
|---|-------|---------|----------|
| 1 | Starter `atlantis-starter-02-apigw-lambda-cache-data-nodejs` was v0.0.47 when reviewed | Stale | The current tag is `v0.0.49` at `aca0f35` (2026-12-09), the same commit Finding 5 cites. Every claim below still holds at `v0.0.49` |
| 2 | The starter's OpenAPI integration URI uses `${WebService.Arn}` | Confirmed | Starter `application-infrastructure/template-openapi-spec.yml:29` and `:47` |
| 3 | The same template sets `AutoPublishAlias` and a `DeploymentPreference` | Confirmed | Starter `template.yml:457` (`AutoPublishAlias: live`), `:459` to `:466` (`DeploymentPreference`, alarm `WebServiceErrorsAlarm`) |
| 4 | The starter has `ConfigWebServiceLambdaPermissionLive` with the comment "Only needed in production for gradual deployments" | Confirmed | Starter `template.yml:643` to `:650`. The block also says "During gradual deployment, traffic shifts from :live alias to $LATEST version" (`:642`), and the unqualified grant at `:632` is introduced by "Without both permissions, gradual deployments (in production) will fail with permission errors". Both statements are inaccurate: CodeDeploy moves the alias between two published versions and never routes to `$LATEST` |
| 5 | All three stages here invoked `$LATEST`; the `live` alias served 0 invocations over 14 days | Partially confirmed, mis-cited | The 14-day figure is from `../0-0-7-api-gateway-live-alias/ISSUE.md:29`. The linked VERIFICATION "Baseline" is a 24-hour window (`VERIFICATION.md:23` to `:33`): `test` 22 and `prod` 224 invocations, all unqualified, 0 on `:live`; `beta` had no traffic in that window, so its integration URI is the only evidence there |
| 6 | The fix `${ReadLambdaFunction.Alias}` resolves through SAM and works inside `AWS::Include`; `UPDATE_COMPLETE` on all three stages on 2026-10-28 | Confirmed | `application-infrastructure/template-openapi-spec.yml:65`; `0-0-7` `VERIFICATION.md`, "Migration deploy results" and "Open runtime items settled" (AWS::Include row) |
| 7 | This repository's `openapi-integration-targets.test.js` is an example guard test | Confirmed | `application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js` (uses `js-yaml`; since v0.0.8 also test T7 against unqualified grants on aliased functions) |
| 8 | Steering `atlantis-multi-resource-src.md` asks for a `Permission` and `PermissionLive` pair per function | Confirmed | `.kiro/steering/atlantis-multi-resource-src.md:233` and `:240`. This repository's copy is byte-identical to the starter's `.kiro/steering/atlantis-multi-resource-src.md` at `aca0f35` |
| 9 | SAM generates an alias permission from the function's `Api` event, scoped to method and path | Confirmed | SAM source `samtranslator/model/sam_resources.py`, `_generate_event_resources`: "When Alias is provided, connect all event sources to the alias and *not* the function" (`"function": lambda_alias or lambda_function`). Runtime: `0-0-7` `VERIFICATION.md`, beta and prod "Permission findings" (`ReadLambdaFunctionMcpV1PostPermissionStage`, source ending `/POST/mcp/v1`) |
| 10 | `ReadLambdaPermissionLive` was deleted in cleanup after the integration switched, and nothing broke | Confirmed | `0-0-7` `VERIFICATION.md`, beta and prod ordering tables, and the "`ReadLambdaPermissionLive` removal on a PROD stage" row |
| 11 | A wildcard permission scoped to `${WebApi}/*` is broader than SAM's per-route one | Confirmed | Starter `template.yml:638` and `:650` (`${WebApi}/*`) versus SAM's `.../POST/mcp/v1` |
| 12 | This repository keeps the unqualified `ReadLambdaPermission` for one release, removal tracked for v0.0.8 | Not confirmed (stale) | Removed in spec `0-0-8-remove-read-lambda-permission` (`CHANGELOG.md`, v0.0.8 Security entry; `template.yml:2142` to `:2149` now holds only the comment). Stage checks passed on `test`, `beta`, and `prod` at deployed commit `699e2b6` (`../0-0-8-remove-read-lambda-permission/VERIFICATION.md`, "Stage checks"). `docs/developer/gradual-deployment.md:145` states both removals |
| 13 | Finding 3.1: the alias update waits for the whole shift before the REST API updates; about 28 minutes on PROD stages; API on the unqualified ARN during that deploy | Confirmed | `0-0-7` `VERIFICATION.md`, "Alias-then-RestApi ordering on the migration deploy" (beta 28 min 15 s, prod 28 min 3 s) |
| 14 | Finding 3.2: retrying the failed Deploy stage after a rollback returns `ChangeSetNotFound`; a new execution works | Confirmed, single observation | `0-0-7` `VERIFICATION.md`, "Restore" table (16:02:21) and "Lesson". Taken from the operator's run notes, not re-queried |
| 15 | Finding 3.3: the stack rollback deletes the candidate version, so the next version number skips it | Confirmed, twice | `0-0-7` drill (48 deleted, restore became 49); `0-0-8-version-scoped-rollback-alarms` `VERIFICATION.md` B2 after the drill (76 deleted, next became 77) |
| 16 | Finding 4: network template `v0.2.1/2026-12-08` has no response headers policy; only `CloudFrontStaticFunctionViewerResponse` | Confirmed | Upstream `templates/v2/network/template-network-route53-cloudfront-s3-apigw.yml:8` (`# Version: v0.2.1/2026-12-08`), 0 matches for `ResponseHeadersPolicy`, parameter at `:280`, wiring at `:828` to `:851`. The template repository's newest commit (`70d3789`, 2026-12-18) did not change this file's version |
| 17 | Finding 5.1: starter rollback alarm is function-wide, 900 s, threshold more than 1 | Confirmed | Starter `template.yml:667` to `:685` |
| 18 | Finding 5.2: SAM's guide documents a version-scoped alarm | Confirmed in a prior spec | `0-0-8-version-scoped-rollback-alarms/PLAN.md`, claim 11. Not re-fetched here |
| 19 | Finding 5.3: beta drill timings (89 s, 18 s, 45 s), first failure at 10% traffic | Confirmed | `0-0-8-version-scoped-rollback-alarms/VERIFICATION.md`, "Drill proof on `beta`", R1 to R5. The first 5xx came 76 s into a `Linear10PercentEvery3Minutes` shift, so inside the 10% step |
| 20 | Finding 5.4: starter handler and routes catch every exception and return 500 | Confirmed | Starter `src/lambda/web-service/index.js:69` to `:75`, `routes/index.js:73` to `:75` |
| 21 | Finding 5.5: CodeDeploy hook naming and permissions; the hook runs with the pipeline's `DeployRole` | Confirmed in a prior spec | `0-0-8-version-scoped-rollback-alarms/PLAN.md`, claim 13. Starter `template.yml:462` (`Role: !Ref DeployRole`) |

Not in the issue, found during the check:

| # | Finding | Evidence |
|---|---------|----------|
| N1 | Starters 00 and 01 carry the same permission pair and the same function-wide alarm. They have no OpenAPI `DefinitionBody`, so SAM builds the integration from the `Api` event and, by the SAM source above, targets the alias. Finding 1 therefore does not apply to them, but Finding 2 and Finding 5 do | Starter-00 `template.yml:325`, `:405`, `:416`, alarm at `:432` to `:441`; starter-01 `template.yml:329`, `:412`, `:419`, alarm at `:435` to `:444`. Read only; not deployed. Starter 03 (CodeBuild container) was not checked |
| N2 | There is a real case where a hand-written alias grant is still needed: an OpenAPI operation that targets the function but has no matching SAM `Api` event. SAM generates permissions only from events | SAM source above; this repository's `openapi-spec-sync.md` one-to-one rule |
| N3 | No open or closed issue in the four upstream repositories matches `alias`, `PermissionLive`, `ExecutedVersion`, or `response headers` | `gh issue list --search` on 2026-12-21. Issues are enabled on all four; Discussions only on `63Klabs/atlantis` |

## 3. Current state

- **This repository.** The Read function's `/mcp/v1` integration targets `${ReadLambdaFunction.Alias}` (`template-openapi-spec.yml:65`). It has no hand-written API Gateway permission; the `>!` comment at `template.yml:2142` to `:2149` explains the departure from the upstream steering. The repo-local rule is in `.kiro/steering/openapi-spec-sync.md` ("Integration Targets and Lambda Permissions", with the note at line 143), and the developer page `docs/developer/gradual-deployment.md:145` describes both removals. The version-scoped rollback alarm `ReadLambdaVersionErrorsAlarm` is at `template.yml:2352`.
- **Why the report exists.** `0-0-7-api-gateway-live-alias` PLAN, Decisions 6 and 7: the upstream items cannot be changed here (`AGENTS.md`, section 2.1), so they are reported. Findings 4 and 5 were appended later by `0-0-8-pin-auth-page-cdn-script` (Decision Q9) and `0-0-8-version-scoped-rollback-alarms` (Requirement 17, commit `14833d5`).
- **Related tracking.** The `upstream-alias-integration-report` entry in `TODO.md` marks this report in progress. The "Security headers and CSP" entry (in-repo security headers through a viewer-response function) says it may be dropped or simplified if Atlantis adds response headers policy support, so Finding 4's outcome feeds that item. Issue [#28](https://github.com/63Klabs/atlantis-mcp/issues/28) (PreTraffic hook) is this repository's own follow-up to Finding 5.6.
- **Evidence location.** All specs cited are on `main` at `699e2b6`, which is also the `github/main` ref in this clone, so permalinks at that commit will resolve for upstream readers (assuming the repository is public; I could not query its visibility, because the agent-deploy guard intercepted the call).

## 4. Review

### 4.1 Security

- **Disclosure.** None of the findings is an exploitable weakness. Finding 1 is a deployment-safety gap, Finding 2 a least-privilege point, Finding 4 missing hardening headers. Public GitHub issues are appropriate. Finding 4 needs no exploit detail and the draft has none.
- **Identifiers.** The draft `ISSUE.md` contains no account IDs, ARNs, or API IDs (checked by search). The VERIFICATION files it links do contain the account ID, REST API IDs, and stage URLs. They are already published on `main`, so linking adds no new exposure, but the issue bodies themselves should carry none of these values.
- **Least privilege upstream.** The starter's unqualified grant (`template.yml:632` to `:638`) lets every method, path, and stage of the API invoke `$LATEST`. After Finding 1's fix nothing uses it, so it becomes a standing grant with no purpose. This repository has shown that both hand-written grants can go (0-0-7 and 0-0-8). Suggesting only `PermissionLive`'s removal, as the draft does, leaves the broader grant in place. Decision 4 suggests removing both, in order.
- **Fail-closed note for the suggestion.** Removing hand-written grants fails closed: a missing permission gives a 5xx from API Gateway, not wider access. N2 is the case that would break, so the report should state it.

### 4.2 Software engineering

- **Accuracy of the text.** Claims 1, 5, and 12 need rewording (section 6). Relative links such as `../0-0-7-api-gateway-live-alias/VERIFICATION.md` do not resolve in an upstream issue. The draft cites a "Permission findings" section; that is a paragraph label inside "Beta stage results" and "Prod stage results", not a heading, so a link needs to point to the stage section.
- **Suggested starter test.** This repository's guard uses Jest and `js-yaml` with a CloudFormation schema. The starter's `web-service` package already runs Jest (`tests/index.test.js`), so a similar test fits the starter's setup. The report should describe the check (an aliased function referenced through `.Arn` in the OpenAPI spec fails; an unqualified `AWS::Lambda::Permission` on an aliased function fails) and link the file, not ask them to copy it.
- **Structure.** One issue that covers the starter, the steering, the network template, and pipeline behaviour mixes owners and repositories. Decisions 1 to 3 split it into two issues.

### 4.3 Cloud engineering

- **What a starter user meets when applying Finding 1.** The first deploy with the alias URI on a PROD stage runs the full shift before the REST API switches (about 28 minutes here), and during that deploy the API still calls `$LATEST`. The `PermissionLive` deletion happens in the cleanup phase after the REST API and stage updates, so there is no window without a grant (observed on `beta` and `prod`). DEV and TEST stacks never had `PermissionLive` (`Condition: IsProduction`). This belongs next to the fix in the report, so Finding 3.1 moves into Finding 1 as migration notes.
- **Revert path.** Reverting the URI to `.Arn` needs the unqualified grant back. That is why this repository kept it for one release. The report should suggest the same order: change the URI and drop `PermissionLive` together, drop the unqualified grant one release later.
- **Finding 4 scope.** A response headers policy parameter would change the network stack only when set, and the draft already asks for an empty default. The managed `SecurityHeadersPolicy` ID was confirmed in `0-0-8-pin-auth-page-cdn-script` PLAN (third pass).
- **Finding 3.2 and 3.3.** They are CodePipeline and CloudFormation behaviour that any Atlantis pipeline will show, independent of the starter. Their natural owner is the pipeline template or platform documentation. Decision 2 keeps them in the starter issue as rollout notes for the deployment docs.
- **Cost and live systems.** Nothing here touches a deployed stage. Filing issues is free but public and hard to retract, so each issue needs a go-ahead (Decision 5).

## 5. Gaps and observations

- The draft's "To do" does not say where the issue URLs are recorded afterwards. They should go into this spec (ISSUE.md is not edited by planning, so into the tasks and a short record file), the `TODO.md` entry, and the `openapi-spec-sync.md` note, so the follow-up "drop the deviation note" has a trigger.
- "Expected outcome" names only `openapi-spec-sync.md`. The deviation is also recorded at `template.yml:2142` to `:2149` and `docs/developer/gradual-deployment.md:145`. All three change when upstream adopts the fix. That later change is a follow-up spec, not part of this one.
- The prod stage-check timestamp in `0-0-8-remove-read-lambda-permission/VERIFICATION.md` (2026-12-15T01:16Z) is earlier than the `test` check (2026-12-15T21:50Z) at the same commit, which cannot match the promotion order. It is probably a date typo. The report should cite the commit and "all three stages", not that timestamp. Note only.
- Finding 5.2 and 5.5 rest on documentation reads from the earlier spec. They were not re-fetched here. Low risk, since the alarm form was deployed and drilled.
- Finding 4's TODO dependency (the "Security headers and CSP" entry in `TODO.md`) means the network template issue URL should also be linked from that entry.
- No tests or application docs change in this spec.

## 6. Proposed approach

**Fixed by project constraints:**

- This repository edits no upstream template, starter, or upstream-managed steering (`AGENTS.md` 2.1; ISSUE). It only reports.
- No `CHANGELOG.md` entry: filing a report changes no behaviour (`changelog-convention-application.md`, "Documentation and internal changes").
- The deviation notes in `openapi-spec-sync.md`, `template.yml`, and `docs/developer/gradual-deployment.md` stay until upstream responds (ISSUE, "To do" 3).
- Issue bodies contain no account IDs, ARNs, REST API IDs, stage hostnames, or alarm physical names. Evidence is linked by permalink at `699e2b6b2f5039daa57736cfd3987ad15fe1b8b6`.
- `ISSUE.md` stays as the original draft. The revised text lives in the report files below.

**Two upstream issues (Decisions 1 to 3):**

| Issue | Repository | Contents |
|-------|------------|----------|
| Starter issue | `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs` | Finding 1 (with Finding 3.1 as migration notes), Finding 2, Finding 5, rollout notes (Finding 3.2 and 3.3), and a "Same pattern elsewhere" section for starters 00 and 01 |
| Network template issue | `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` | Finding 4 |

Each issue numbers its findings from 1 within its own body. The starter issue's title names the main effect: the integration bypasses gradual deployment, plus the related permission and alarm defaults. Neither issue gets labels or an assignee, as with [#28](https://github.com/63Klabs/atlantis-mcp/issues/28).

**Starter issue text:**

1. **Integration targets the unqualified ARN.** Cite starter `v0.0.49` (`aca0f35`): `template-openapi-spec.yml:29` and `:47`, `template.yml:457`, `:459` to `:466`. Effect here: in a 14-day look-back before the change and a 24-hour baseline on the day of the change, the alias served no invocations; on the one stage with no traffic, the integration URI shows the same. The fix and its verification (`${<Function>.Alias}`, works inside `AWS::Include`, `UPDATE_COMPLETE` on three stages). Point out the two inaccurate comments (`template.yml:632` area and `:642`). Suggested change: reference `.Alias` when `AutoPublishAlias` is set, plus a guard test; describe the test's two checks and link this repository's file.
   - **Migration notes** (Finding 3.1): on a PROD stage the first deploy with the alias URI runs the whole shift before the REST API updates (about 28 minutes here), and the API still calls `$LATEST` during that deploy. `PermissionLive` is deleted in cleanup after the REST API and stage updates, so there is no window without a grant.
2. **Hand-written grants become redundant** (Decision 4). Mechanism: SAM connects event sources to the alias when `AutoPublishAlias` is set (SAM source, `_generate_event_resources`), so each `Api` event yields an alias grant scoped to its method and path. Suggested order: switch the URI and drop `PermissionLive` in one change; drop the unqualified `${WebApi}/*` grant on `$LATEST` one release later, for revert safety. Evidence: this repository did both (0-0-7, then 0-0-8), with stage checks passed on all three stages. Exception (N2): an OpenAPI operation that targets the function without a matching `Api` event still needs a hand-written alias grant. Steering change: the same, in `atlantis-multi-resource-src.md` ("CloudFormation Template Adjustments" table and per-function list).
3. **Rollback alarm watches the whole function.** Finding 5 as drafted, with line numbers (`template.yml:667` to `:685`, `index.js:69` to `:75`, `routes/index.js:73` to `:75`, `template.yml:462`).
4. **Rollout notes for the deployment docs** (Decision 2): a Deploy-stage retry after a rolled-back deploy fails with `ChangeSetNotFound`, and a new pipeline execution works (one observation); the rollback deletes the candidate version, so the next version number skips it (two observations).
5. **Same pattern elsewhere** (Decision 3): starters 00 and 01 carry the permission pair and the function-wide alarm (file and line references from N1). They build the integration from the `Api` event, so the alias problem does not apply. Checked by reading, not by deploying.
6. **Closing:** the change is the owners' call. This repository keeps its local deviation until they respond.

**Network template issue text:** Finding 4 as drafted, citing `template-network-route53-cloudfront-s3-apigw.yml` `v0.2.1/2026-12-08`, the parameter at `:280` and the wiring at `:828` to `:851`, and the managed `SecurityHeadersPolicy` as an example value.

**Spec documents (Decision 6):** short `requirements.md`, `design.md`, and `tasks.md`. Requirements come from this section, design is the outline of each body, and tasks follow the steps below.

**Steps:**

1. Write `REPORT-starter-02.md` and `REPORT-template-network.md` in this spec directory, with the title on the first line and the body below.
2. Just before filing, re-check the upstream heads: starter tags, the cited lines in starters 00, 01, and 02, and the network template's version line. Re-read SAM's gradual deployment guide for Finding 5.2 and 5.5. Open each permalink at `699e2b6` on GitHub and confirm it resolves; if one does not (for example because the repository is not public), replace the link with a short summary of the evidence in the body. If anything moved, update the text and say what changed.
3. Scan each body for 12-digit numbers, `execute-api`, `arn:aws:`, and `prod63k`. Any match outside a cited code line is removed.
4. You review each body. Filing waits for an explicit go-ahead per issue.
5. Search each target repository for duplicates again, then file with `gh issue create -R <repo> --title <title> --body-file <file>` (Decision 5). If the agent-deploy guard blocks the call, the agent prints the exact command for you to run. The agent does not try to work around the guard.
6. Record the URLs in `RECORD.md` in this spec, in the `upstream-alias-integration-report` entry and the "Security headers and CSP" entry of `TODO.md`, and as one sentence with a link in the `openapi-spec-sync.md` note (no rule change). Add a `TODO.md` line under 0-0-9 (Decision 7): remove the deviation notes in `openapi-spec-sync.md` (the note under "Integration Targets and Lambda Permissions"), the `>!` comment in `template.yml` above the Read function's log group, and the departure sentence in `docs/developer/gradual-deployment.md`, once upstream changes `atlantis-multi-resource-src.md`; link the starter issue. Stage only the files this step changes, by explicit path.

**Alternatives considered:**

| Alternative | Why not |
|-------------|---------|
| Send the draft as one issue, unchanged | Stale and mis-cited lines, relative links that do not resolve, and owners in two repositories |
| Open a pull request against the starter | Out of scope for this repository (`AGENTS.md` 2.1); the owners decide whether and how to change it |
| Use GitHub Security Advisories | None of the findings is a vulnerability; advisories are private and slower to triage |
| Separate issues for starters 00 and 01, or for the rollout notes | Rejected in Decisions 2 and 3: more issues than the evidence supports |

## 7. Related improvements

| Item | Class (Include / Spin off / Note) | Rationale | Effort | Risk |
|------|-----------------------------------|-----------|--------|------|
| Mention starters 00 and 01 (N1) | Include (Decision 3) | Same permission pair and alarm; leaving them out means the owners fix one of three starters | S | S |
| State the N2 exception in Finding 2 | Include | Without it the suggestion would break an OpenAPI operation with no `Api` event | S | S |
| Correct the inaccurate starter comments (claim 4) | Include | The comments are why readers keep both grants | S | S |
| Link the issue URLs from `TODO.md` and `openapi-spec-sync.md` | Include | Gives the later clean-up a trigger | S | S |
| Drop the local deviation notes once upstream changes | Spin off: `TODO.md` line under 0-0-9 (Decision 7) | Depends on the upstream response | S | S |
| Check starter 03 for the same patterns | Note only | It is a CodeBuild container starter, probably without an API Gateway Lambda integration; not checked | S | S |
| Fix the prod timestamp in `0-0-8-remove-read-lambda-permission/VERIFICATION.md` | Note only | Another spec's record; the report avoids citing it | S | S |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Upstream changes between drafting and filing, so line numbers or versions are wrong | Step 2 re-check, and the commit is cited next to every line number |
| Identifiers leak into a public issue | Constraint in section 6 and the step 3 scan |
| Filing is public and cannot be fully retracted | Per-issue go-ahead (step 4) |
| Starter users remove a hand-written grant and break an operation without an `Api` event | N2 stated in Finding 2 |
| Starter users drop the unqualified grant in the same change as the URI, and a revert then has no grant | The suggested order keeps it one release (Decision 4) |
| The starter issue is long because it carries five sections | Each section opens with a one-sentence summary and the suggested change; evidence follows |
| Claims about starters 00 and 01 are wrong, since they were only read | Labelled as read-only in the issue (Decision 3) |
| The report is read as a request for this repository to change upstream code | Closing paragraph in the starter issue, and the same sentence in the network issue |
| The agent-deploy guard blocks `gh` calls | Fallback in step 5: you run the printed command |

## 9. Locked decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | Q1, option A: one issue per upstream repository. The starter-02 issue gets Findings 1, 2, and 5 with Finding 3.1 as migration notes; the template repository gets Finding 4 | Each owner sees only their part, and Finding 4 can close on its own and unblocks the `TODO.md` security-headers entry |
| 2 | Q2, option A: Finding 3.2 and 3.3 go into the starter-02 issue as "Rollout notes for the deployment docs" | Short, from the same rollout, and the same org runs both repositories |
| 3 | Q3, option A: starters 00 and 01 appear in a "Same pattern elsewhere" section of the starter-02 issue, marked as checked by reading | Informs the owners without filing claims this repository has not deployed |
| 4 | Q4, option A: suggest removing both hand-written grants in order (URI and `PermissionLive` together, the unqualified grant one release later), with N2 as the exception | What this repository did and verified; removes the standing `${WebApi}/*` grant on `$LATEST` |
| 5 | Q5, option A: the agent files with `gh issue create` after a per-issue go-ahead and a duplicate search; if the guard blocks it, the agent prints the command for you | Matches how #28 was filed, and you approve each body |
| 6 | Q6, option A: short `requirements.md`, `design.md`, and `tasks.md` | The spec-naming steering lists all three, and the tasks carry the approval gate |
| 7 | Q7, option A: in the record step, add a `TODO.md` line under 0-0-9 to remove the three local deviation notes once upstream changes the steering, linking the starter issue | `TODO.md` is where this repository tracks follow-ups, and the line costs nothing until upstream acts |

Spin-off dispositions: the local clean-up becomes a `TODO.md` line (Decision 7), created in the record step. No upstream or repository issue is created by planning; filing the two upstream issues is part of the work itself (Decisions 1 and 5).

## 10. Open questions and recommendations

No open questions. Q1 to Q7 are answered; see Decisions 1 to 7 in section 9.
