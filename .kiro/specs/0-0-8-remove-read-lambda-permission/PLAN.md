# Remove the unqualified `ReadLambdaPermission` grant

> **Status**: Locked on 2026-12-15. Q1 to Q3 answered (all A); no open questions. Ready for `requirements.md`.
> **Spec**: [SPEC.md](SPEC.md)
> **Reviewed against**: `dev` at `f8f58c9` on 2026-12-15. The working tree was clean at review time.

## 1. Summary

`ReadLambdaPermission` lets API Gateway invoke the unqualified Read function (`$LATEST`) for any method and path of the REST API. Nothing uses it since v0.0.7 moved the `/mcp/v1` integration to the `live` alias. The spec asks to delete it in v0.0.8. The review confirms that nothing else depends on it and that deleting it is safe on every stage that already runs v0.0.7. The change is one resource in `template.yml`, a comment, one documentation paragraph, a changelog entry, and the TODO checkbox. The plan recommends one small guard test so the grant cannot return unnoticed, and a read-only post-deploy check.

## 2. Assessment of the spec

| ID | Requirement | Verdict | Evidence |
|----|-------------|---------|----------|
| R1 | Delete `ReadLambdaPermission` from `template.yml` | Clear and feasible | Defined at `application-infrastructure/template.yml:2154-2160`. No `DependsOn`, `!Ref`, or `!GetAtt` points at it (searched `template.yml` for `ReadLambdaPermission`: only the definition and the comment at `:2151-2153`). |
| R2 | Remove the "kept for one release" comment | Clear and feasible | Comment at `template.yml:2151-2153`. The comment block above it (`:2143-2150`) explains why no permission is hand-written for the alias. That explanation stays. |
| R3 | Update documentation that calls it a temporary safety net | Clear and feasible | `docs/developer/gradual-deployment.md:145` and `:147` ("three places" count). `CHANGELOG.md:127` is under the released v0.0.7 heading and is not edited. |
| R4 | Ship in v0.0.8 | Clear and feasible | `CHANGELOG.md:8` is `## v0.0.8 (unreleased)`, the only unreleased heading. |
| R5 | Integration keeps targeting the alias | Clear and feasible | `template-openapi-spec.yml:58-65` uses `${ReadLambdaFunction.Alias}`. Guarded by `read-function/tests/unit/architecture/openapi-integration-targets.test.js` (T1, T2). |
| R6 | Removal is safe (the premise of "unused") | Unverifiable by reading | The template shows no other invoker (Section 3). Whether a deployed stack matches needs a read-only check of the deployed function policy, see Q3. |

Trade-offs the spec makes:

| Decision | Alternative given up | Cost of the choice |
|----------|----------------------|--------------------|
| Remove after one release | Keep it indefinitely | After removal, reverting the integration URI to the unqualified ARN needs the permission added in an earlier deploy (Section 4.4). |
| Delete in v0.0.8 with the other changes | Ship as its own early release | One more resource change in a release that already changes IAM (`check-bucket-access-tag`). Low risk, since the resource is independent. |

## 3. Current state

- **The resource.** `ReadLambdaPermission` grants `lambda:InvokeFunction` on `ReadLambdaFunction` (unqualified) to `apigateway.amazonaws.com` with `SourceArn arn:aws:execute-api:<region>:<account>:${WebApi}/*` (`template.yml:2154-2160`). That covers every stage, method, and path of the API.
- **Why it exists.** It arrived with the hand-written permission pair in `5ec1235` when the integration called the unqualified ARN. 0-0-7 moved the integration to the alias and deleted `ReadLambdaPermissionLive`. It kept this one for revert safety ([0-0-7 PLAN.md](../0-0-7-api-gateway-live-alias/PLAN.md) Decision 2, [design.md](../0-0-7-api-gateway-live-alias/design.md) "Why `ReadLambdaPermission` stays").
- **Who invokes the function.** The Read function has one event, `McpV1Post` (`template.yml:983-989`, `Type: Api`, `POST /mcp/v1`). SAM generates a permission on the alias for it, scoped to `POST /mcp/v1`. The other references to `ReadLambdaFunction` in `template.yml` are alarm dimensions, outputs, and the alias (`:2337`, `:2390-2394`, `:2451`, `:2514`, `:2534`). None is an invoker. There is no function URL, EventBridge rule, or other event source for it.
- **Deployed evidence.** 0-0-7 [VERIFICATION.md](../0-0-7-api-gateway-live-alias/VERIFICATION.md) shows beta and prod migrated to the alias, with all requests afterward returning 200 under `Resource=<fn>:live`, and the unqualified policy holding only this statement.
- **Tests and docs that mention it.** No test asserts the permission (searched the `.js`, `.mjs`, and `.py` files outside `node_modules`). Docs: `docs/developer/gradual-deployment.md:145,147`. Specs and the released v0.0.7 changelog mention it historically.
- **Related plan.** [0-0-8-version-scoped-rollback-alarms PLAN.md](../0-0-8-version-scoped-rollback-alarms/PLAN.md) (row 3 and Section 7) notes that removing this grant also removes the last way an API call could reach `$LATEST`.

## 4. Review

### 4.1 Architecture

The application is serverless and event-driven (`AGENTS.md` sections 5 and 7), with API Gateway invoking Lambda through SAM-generated permissions. Removing a dead hand-written grant moves the Read function to the standard shape: the `Api` event owns its permission. The change fits and adds no resources. The `McpV1Post` permission stays in the same stack.

### 4.2 Security

- Removes authority nothing uses. The grant allows any method and path of this API to reach `$LATEST`, so a future route that points at the unqualified ARN would work by accident. This matches least privilege in `AGENTS.md` section 3.3.
- Fail-closed on a mistake: if a future integration points at the unqualified ARN, API Gateway returns 500 for it instead of running `$LATEST`. That is the intended behavior.
- No secrets, logs, or input handling change.

### 4.3 Software engineering

- Dependencies: none found (Section 2, R1).
- Tests: no existing test fails. Nothing guards against re-adding an unqualified grant for an aliased function. See Q1.
- Docs: `gradual-deployment.md` must stop describing the grant as present. The "three places" sentence becomes two places (the template comment and the steering section) plus the page itself.

### 4.4 Cloud engineering

- **Update ordering.** CloudFormation deletes a removed resource in the cleanup phase, after all updates (design.md of 0-0-7 relies on the same rule). On PROD stages the alias update waits for the whole CodeDeploy shift, about 28 minutes, so the delete lands at the end of the deploy. If the deploy rolls back, the grant is not deleted.
- **Direct upgrade from before v0.0.7.** A stack that goes straight to v0.0.8 flips the integration to the alias and deletes this grant in one update. The alias permission from `McpV1Post` is unchanged by this change and, per 0-0-7 VERIFICATION.md, already existed on the alias in every stage. The delete runs in cleanup, after the `RestApi`, deployment, and stage updates, so no window opens. This was shown for the permission pair in 0-0-7. The same ordering applies here.
- **Stages.** The resource has no condition, so it is deleted on test, beta, and prod alike. Beta and prod migrated to the alias with verification. The state of the `test` stage's policy is not recorded in 0-0-7 VERIFICATION.md, so Q3 covers a check on all three.
- **Rollback.** Reverting the removal (git revert, redeploy) recreates the grant. Reverting the integration URI to the unqualified ARN after this change needs the grant first. Order for that case: deploy the permission, then deploy the URI change. The page `gradual-deployment.md` should say this in one sentence.
- **Cost, quotas, observability.** None change.

## 5. Gaps and observations

- `TODO.md` lists the item without a link. Other 0-0-8 items link `ISSUE.md`. This spec uses `SPEC.md`, so the TODO line can link it when the spec is done.
- `docs/developer/gradual-deployment.md:147` says the deviation is recorded in three places, one of which is "the comment above `ReadLambdaPermission`". After the removal the comment stays, attached to the section header, so the count and wording need a check.
- The comment block at `template.yml:2143-2150` sits under the header `# -- Lambda permissions allowing API Gateway to Execute Read Lambda --`. With no resource below it, the block must move to a place where it still guides a future editor. See Section 6.
- `AuthLambdaPermission` (`template.yml:1334-1340`) has the same broad `${WebApi}/*` source. It is needed (the Auth function has no alias), so it is outside this spec.

## 6. Proposed approach

1. In `template.yml`, delete `ReadLambdaPermission` and the "Unused since..." comment (`:2151-2160`). Keep the 0-0-7 explanation (`:2143-2150`) as a standalone comment at the same position, retitled so it does not describe a section with resources. It still tells editors not to hand-write an alias permission.
2. In `docs/developer/gradual-deployment.md`, rewrite the paragraph at `:145` to say the grant was removed in v0.0.8, drop the "temporary revert safety net" wording, fix the "three places" sentence at `:147`, and add the one-sentence revert order from Section 4.4.
3. `CHANGELOG.md`, `v0.0.8 (unreleased)`: one entry for `template.yml` under **Security** (Decision 7). Wording must say what the operator sees: the unqualified function loses its API Gateway invoke grant, nothing that serves requests is affected, and reverting the integration URI to the unqualified ARN would need the grant re-added first. Affects v0.0.1 through v0.0.7. No action needed.
4. `TODO.md`: tick the item and link this spec.
5. Guard test (Decision 6): add assertion T7 to `read-function/tests/unit/architecture/openapi-integration-targets.test.js`. T7 fails when any `AWS::Lambda::Permission` in `template.yml` has a `FunctionName` that names an aliased function (`ALIASED_FUNCTIONS`, today only `ReadLambdaFunction`) without a qualifier. It must fail against the template before step 1 and pass after it.
6. Verification (Decision 8): `VERIFICATION.md` in this spec directory lists read-only owner checks for `test`, `beta`, and `prod`, run after each stage deploys: `aws lambda get-policy` on the unqualified Read function, `aws lambda get-policy --qualifier live`, and one `POST /mcp/v1` request. Expected: no `ReadLambdaPermission-*` statement on the unqualified function (the call may return `ResourceNotFoundException` when no statement is left, which also passes), the SAM alias statement for `POST /mcp/v1` present on `:live`, and HTTP 200. The agent writes the checks; the owner runs them and records the results.

| Resource | Origin | Fit | Alternative considered |
|----------|--------|-----|------------------------|
| `ReadLambdaPermission` (`AWS::Lambda::Permission`) | Spec | Removed. No other resource depends on it | Narrow its `SourceArn` to `POST /mcp/v1` instead of deleting. Rejected: it would still grant the unqualified function and duplicate SAM's alias permission |
| SAM `ReadLambdaFunctionMcpV1PostPermissionStage` | Existing, generated | Stays. Only grant for the Read function | None |

## 7. Related improvements

| Item | Class | Rationale | Effort | Risk |
|------|-------|-----------|--------|------|
| Guard test for no unqualified permission on an aliased function | Include (Decision 6) | Keeps the 0-0-7 rule from regressing, in the test file that already guards the alias rule | S | Low |
| Narrow `AuthLambdaPermission` `SourceArn` from `${WebApi}/*` to the three Auth routes | Spin off (candidate only, Decision 9) | Same least-privilege reasoning, but a live Auth path and a different function. Needs its own review | S | Medium |
| Update `.kiro/steering/atlantis-multi-resource-src.md` | Note only | Upstream-managed. The report to Atlantis is tracked in [0-0-8-upstream-alias-integration-report](../0-0-8-upstream-alias-integration-report/ISSUE.md) | n/a | n/a |

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| A caller or integration still reaches `$LATEST` through API Gateway and starts returning 500 | Template shows no such caller (Section 3). Read-only policy check and a request on each stage after deploy (Decision 8) |
| A later revert of the integration URI to the unqualified ARN fails without the grant | One sentence in `gradual-deployment.md` gives the deploy order. A revert of the URI is not planned |
| The pipeline deploy of the delete fails | A deletion of a permission has no dependents. If it fails, CloudFormation rolls the stack back and the grant stays |
| Docs drift (the "three places" count, the TODO line) | Listed in Section 6 steps 2 and 4, checked in the final task |

## 9. Locked decisions

| # | Decision | Source | Rationale |
|---|----------|--------|-----------|
| 1 | Delete `ReadLambdaPermission` in v0.0.8 | SPEC.md | One-release retention from 0-0-7 is over |
| 2 | The integration stays on the alias and the SAM-generated permission stays the only Read grant | SPEC.md | Settled in 0-0-7 |
| 3 | No change to `AuthLambdaPermission`, the alarms, the OpenAPI spec, or upstream templates | SPEC.md | Non-goals |
| 4 | Keep the 0-0-7 explanatory comment in `template.yml`, drop only the temporary note | Review | The comment still guards against re-adding a hand-written grant |
| 5 | Do not edit the released v0.0.7 changelog entry that mentions the future removal | `changelog-convention-application.md` rule 2 | Released sections are locked |
| 6 | Add guard assertion T7 to `openapi-integration-targets.test.js`: no `AWS::Lambda::Permission` in `template.yml` names an aliased function without a qualifier | Q1, option A | The file already loads `template.yml`, guards the alias rule, and runs in the Build stage |
| 7 | Changelog entry under **Security**, two sentences, no severity claim | Q2, option A | The reason for the removal is least privilege |
| 8 | Read-only owner checks on `test`, `beta`, and `prod`, written to `VERIFICATION.md`; the agent runs no AWS command and pushes no branch | Q3, option A | Covers R6, the one claim the template cannot prove |
| 9 | The `AuthLambdaPermission` narrowing is recorded here as a spin-off candidate only. This spec does not create an issue or a TODO line for it | Review | Separate function and a live path; the owner decides whether to file it |

## 10. Open questions and recommendations

No open questions. Q1 to Q3 were answered on 2026-12-15 (all option A) and are Decisions 6 to 8.
