# Record

## Starting state

Output of `git status --short` at the repository root, run for task 1.1 before this spec created any other file:

```text
 M .kiro/specs/0-0-8-agent-deploy-kit/tasks.md
 M .kiro/specs/0-0-8-agent-deploy-kit/tasks.meta.json
 M TODO.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/PLAN.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/design.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/requirements.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/tasks.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/tasks.meta.json
```

The three tracked changes (`TODO.md` and the two files under `.kiro/specs/0-0-8-agent-deploy-kit/`) existed before this spec and are left as they are. `ISSUE.md` does not appear because it is already tracked and unchanged. `RECORD.md` was created after this output was captured.

## Local line re-check (task 1.2)

Checked against the working tree; every line in the `design.md` re-check table is where the table says. No edit to `design.md` was needed.

| Item | Line | Found |
|------|------|-------|
| Steering Deviation note | `.kiro/steering/openapi-spec-sync.md:143-146` | The `> **Note**` block, ending with the `PLAN.md` reference |
| Template Deviation note | `application-infrastructure/template.yml:2143-2149` | The section comment and the six `>!` comment lines |
| Developer doc departure sentence | `docs/developer/gradual-deployment.md:145` | "For the Read function, this repository therefore has no hand-written permission..." |
| 0-0-8 report entry | `TODO.md:15` | `- [~] [upstream-alias-integration-report](...)`, in the `## 0-0-8` section |
| Future "Security headers and CSP" entry | `TODO.md:33` | `- [ ] Security headers and CSP ...`, in the `## Future` section |
| Start of the 0-0-9 list | `TODO.md:17-19` | `## 0-0-9` heading at 17, `Target: Late December 2026` at 19 |

## Upstream heads

Task 2.1, checked 2026-12-22 (UTC) with `git ls-remote https://github.com/63Klabs/<repository>.git HEAD`. The expected SHA is the one in the Upstream heads of `requirements.md`. No head moved, so no clone, line re-check, or permalink update is needed (tasks 2.2 and the `design.md` link prefixes stand as they are).

| Repository | Expected SHA | Current SHA | Moved |
|------------|--------------|-------------|-------|
| `atlantis-starter-02-apigw-lambda-cache-data-nodejs` | `aca0f3587bb2f41401686d2f53e2e0087d10712a` | `aca0f3587bb2f41401686d2f53e2e0087d10712a` | no |
| `atlantis-starter-00-basic-apigw-lambda-nodejs` | `fdeb1aec92cb9a2f1b482cf6b6c36944aef17df0` | `fdeb1aec92cb9a2f1b482cf6b6c36944aef17df0` | no |
| `atlantis-starter-01-basic-apigw-lambda-py` | `e584eda9a5b09df87a34223792347994119f43fe` | `e584eda9a5b09df87a34223792347994119f43fe` | no |
| `atlantis-cfn-template-repo-for-serverless-deployments` | `70d37899b24a313ef3a2cb4e81ff59df714ff17f` | `70d37899b24a313ef3a2cb4e81ff59df714ff17f` | no |

The starter-00 and starter-01 repository names come from the PLAN.md "Reviewed against" line (PLAN.md line 5); both resolved with `git ls-remote`.

Starter-02 tags matching `refs/tags/v0.0.*` (`git ls-remote --tags`): 42 tags, `v0.0.8-beta`, `v0.0.9-beta`, `v0.0.10-beta` to `v0.0.12-beta`, and `v0.0.13` to `v0.0.49`. The newest, `v0.0.49`, points to `aca0f3587bb2f41401686d2f53e2e0087d10712a`, the same commit as `HEAD`. `v0.0.48` is `47c3a9ed3ca0393a594a42ea55fdb5ab2e6b07eb` and `v0.0.47` is `bff7199eff297f8abc1a405b64cc2d4d71766521`. No tag is newer than `v0.0.49`.
Task 2.2 required no re-check because no head moved; no clone was made and `design.md` was not changed.

## SAM guide

Task 2.3, read 2026-12-22 (UTC). The guide is `https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html`. The reference it links is [`docs/safe_lambda_deployments.rst`](https://github.com/aws/serverless-application-model/blob/v1.118.0/docs/safe_lambda_deployments.rst) in the SAM repository, read at tag `v1.118.0` (the release `design.md` pins) and on `master`; both give the same text for the points below.

- **Version-scoped alarm pattern: confirmed in the SAM reference, not on the guide page.** The guide page only lists an alias alarm and a "latest version" alarm by name under `DeploymentPreference.Alarms` and does not show their dimensions; the reference defines the latest-version alarm with `FunctionName`, `Resource` (`<function>:live`), and `ExecutedVersion` set to `!GetAtt <Function>.Version.Version`, `Errors` metric, period 60, threshold 0.
- **`CodeDeployHook_` prefix: confirmed in the SAM reference, not on the guide page.** The reference names its example hook `CodeDeployHook_preTrafficHook` and says the SAM-created `CodeDeployServiceRole` may invoke only functions with that name prefix; the guide page does not mention the prefix.
- **Result: the pattern and the prefix have not changed; the cited page has.** Finding 5.2 and Finding 5.5 in `ISSUE.md` attribute both to the guide page, which no longer shows them. Reword both to cite the SAM reference at `v1.118.0` (and keep the guide URL for the hooks and alarms overview). `design.md` Component 1, section 3, "SAM guide URL" in the Links column needs the same change.
- **Finding 5.5 also needs a qualifier.** The prefix limit belongs to the role SAM creates; the starter passes its own `DeployRole` (`template.yml:462`), so what the hook may be invoked as depends on that role's policy, which this repository cannot see. The sentence "CodeDeploy runs the hook with the pipeline-provided `DeployRole`" is not in either document; it rests on the starter line and the earlier spec's PLAN (claim 13).

## Permalinks

Task 2.4, checked 2026-12-22 (UTC) at the Evidence commit `699e2b6b2f5039daa57736cfd3987ad15fe1b8b6` (`git rev-parse 699e2b6`). Read-only `git show`, `git cat-file`, and `grep`; no commit and no AWS command. Each heading was read with `git show 699e2b6:<path> | grep -E '^#{1,6} '`, and its anchor was derived as GitHub does: lower case, punctuation other than hyphens removed, spaces turned into hyphens. Every anchor in `design.md` matched. No anchor needs correcting, so task 3.1 can use the anchors exactly as written in `design.md`.

### Heading anchors

| File at Evidence commit | Anchor in `design.md` | Heading found | Heading text | Corrected anchor |
|-------------------------|-----------------------|---------------|--------------|------------------|
| `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md` | `#baseline-before-the-migration-deploy` | yes | `## Baseline (before the migration deploy)` | none needed |
| same | `#migration-deploy-results` | yes | `## Migration deploy results` | none needed |
| same | `#open-runtime-items-settled` | yes | `## Open runtime items settled` | none needed |
| same | `#beta-stage-results-2026-10-28-utc` | yes | `### Beta stage results (2026-10-28, UTC)` | none needed |
| same | `#prod-stage-results-2026-10-28-utc` | yes | `### Prod stage results (2026-10-28, UTC)` | none needed |
| same | `#restore` | yes | `### Restore` (one heading with this name in the file) | none needed |
| `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md` | `#stage-checks` | yes | `## Stage checks` | none needed |
| `.kiro/specs/0-0-8-version-scoped-rollback-alarms/VERIFICATION.md` | `#drill` | yes | `### Drill` (under `## Beta stage`; one heading with this name in the file) | none needed |
| same | `#restore` | yes | `### Restore` (under `## Beta stage`; one heading with this name in the file) | none needed |

### Paths without a heading anchor

`git cat-file -e 699e2b6:<path>` exited 0 for each path.

| Path at Evidence commit | Exists |
|-------------------------|--------|
| `.kiro/specs/0-0-7-api-gateway-live-alias/ISSUE.md` | yes |
| `application-infrastructure/template-openapi-spec.yml` | yes |
| `application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js` | yes |
| `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md` | yes |
| `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md` | yes |
| `.kiro/specs/0-0-8-version-scoped-rollback-alarms/VERIFICATION.md` | yes |

### Line anchors spot-checked

These are outside the heading-anchor scope of task 2.4. They were read at the same time, and task 4.1 still has to open the links.

| Link in `design.md` | Line at Evidence commit |
|---------------------|-------------------------|
| `0-0-7-api-gateway-live-alias/ISSUE.md?plain=1#L29` | A table row: `\| Stage \| /mcp/v1 integration target \| Endpoint type \| live alias points to \| Invocations in 14 days: function / alias \|` |
| `application-infrastructure/template-openapi-spec.yml#L65` | `Fn::Sub: arn:aws:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/${ReadLambdaFunction.Alias}/invocations` |

### Link fetch results (task 4.1)

Checked 2026-12-22 (UTC). Every link to `63Klabs/atlantis-mcp` in the Report files was extracted with `grep -oE` and fetched unauthenticated with `curl -s -o /dev/null -m 30 -w '%{http_code}'`. Each link is at the Evidence commit `699e2b6b2f5039daa57736cfd3987ad15fe1b8b6`; the table drops that prefix. Read-only; no `gh` call was needed.

An unauthenticated 200 means the repository and the commit are public, so a reader without a GitHub account can open these links. The server does not see the `#...` fragment, so the 200 confirms the file; the heading anchors were confirmed in task 2.4 (table above), and the line anchors `#L29-L33` and `#L65` were read at the Evidence commit in that task.

| Report file | Link (path at Evidence commit) | HTTP status | Result |
|-------------|--------------------------------|-------------|--------|
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/ISSUE.md?plain=1#L29-L33` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#baseline-before-the-migration-deploy` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#migration-deploy-results` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#open-runtime-items-settled` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#beta-stage-results-2026-10-28-utc` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#prod-stage-results-2026-10-28-utc` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-7-api-gateway-live-alias/VERIFICATION.md#restore` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md#stage-checks` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-8-version-scoped-rollback-alarms/VERIFICATION.md#drill` | 200 | resolves |
| `REPORT-starter-02.md` | `.kiro/specs/0-0-8-version-scoped-rollback-alarms/VERIFICATION.md#restore` | 200 | resolves |
| `REPORT-starter-02.md` | `application-infrastructure/template-openapi-spec.yml#L65` | 200 | resolves |
| `REPORT-starter-02.md` | `application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js` | 200 | resolves |
| `REPORT-template-network.md` | none | not applicable | the file has no link to `63Klabs/atlantis-mcp` |

The 12 distinct URLs appear 13 times in `REPORT-starter-02.md`: the 0-0-7 `VERIFICATION.md#restore` link is used twice (lines 51 and 52).

Replacements: none. No link failed, so no text in either Report file changed and no summary replaced a link.

### Upstream permalinks and AWS links (task 4.2)

Checked 2026-12-22 (UTC). Read-only: `curl` for the status of every distinct non-`63Klabs/atlantis-mcp` link in the two Report files (35 links: 33 GitHub, 2 AWS documentation), and `raw.githubusercontent.com` at each pinned SHA (`v1.118.0` for SAM) into a `mktemp -d` directory, deleted afterwards. Each cited line range was read and compared with what the Report says it shows. No commit, no AWS command.

- **HTTP status** is the final status with redirects followed (`curl -L`). The four `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` links and the repository itself return `301` to `63Klabs/atlantis-sam-templates` (the repository was renamed; the same SHA and path resolve there). All other links returned `200` with no redirect.
- **Line check** `ok` means the range holds the code the Report cites, with no shift. `fixed` would mean the Report text was changed. **No range was wrong and no link was dead, so no Report text changed (0 fixes).**
- Two checks beyond the ranges: `grep -c ResponseHeadersPolicy` on the template file at the pinned SHA gives 0 (the "no match" claim in `REPORT-template-network.md` holds), and `CloudFrontStaticFunctionViewerResponse` appears at L280 (parameter) and L840 and L884 (the two uses), as the Report says.

| Link (repository at pinned SHA, path, anchor) | HTTP | Line check |
|-----------------------------------------------|------|------------|
| starter-02 `aca0f35`, tree | 200 | n/a |
| starter-02, `template-openapi-spec.yml#L29` | 200 | ok: `${WebService.Arn}` in the integration URI |
| starter-02, `template-openapi-spec.yml#L47` | 200 | ok: same URI form |
| starter-02, `template.yml#L457-L466` | 200 | ok: `AutoPublishAlias: live`, `DeploymentPreference` through the alarm list |
| starter-02, `template.yml#L459-L466` | 200 | ok: `DeploymentPreference` and `Alarms` (`WebServiceErrorsAlarm` at L466) |
| starter-02, `template.yml#L462` | 200 | ok: `Role: !Ref DeployRole` |
| starter-02, `template.yml#L624-L628` | 200 | ok: comment says both grants are needed |
| starter-02, `template.yml#L632-L638` | 200 | ok: `ConfigWebServiceLambdaPermission`, `${WebApi}/*` |
| starter-02, `template.yml#L642` | 200 | ok: comment "traffic shifts from :live alias to $LATEST" |
| starter-02, `template.yml#L643-L650` | 200 | ok: `ConfigWebServiceLambdaPermissionLive`, `${WebApi}/*` |
| starter-02, `template.yml#L667-L684` | 200 | ok: `WebServiceErrorsAlarm`, one `FunctionName` dimension, period 900, threshold 1 |
| starter-02, `src/lambda/web-service/index.js#L69-L75` | 200 | ok: `catch` and `statusCode: 500` |
| starter-02, `src/lambda/web-service/routes/index.js#L73-L75` | 200 | ok: `catch` and `RESP.reset({statusCode: 500})` |
| starter-02, `.kiro/steering/atlantis-multi-resource-src.md?plain=1#L233-L240` | 200 | ok: "ApiGateway Permission to Invoke" row and the per-function list |
| starter-00 `fdeb1ae`, tree | 200 | n/a |
| starter-00, `template.yml#L325-L334` | 200 | ok: `AutoPublishAlias` and `DeploymentPreference` with `Alarms` |
| starter-00, `template.yml#L397-L423` | 200 | ok: comments, `ConfigLambdaPermission`, `ConfigLambdaPermissionLive` |
| starter-00, `template.yml#L427-L444` | 200 | ok: `AppFunctionErrorsAlarm`, `FunctionName` only |
| starter-00, `src/index.js#L42-L47` | 200 | ok: `catch` and `statusCode: 500` |
| starter-01 `e584eda`, tree | 200 | n/a |
| starter-01, `template.yml#L329-L338` | 200 | ok: `AutoPublishAlias` and `DeploymentPreference` with `Alarms` |
| starter-01, `template.yml#L400-L426` | 200 | ok: comments, `ConfigLambdaPermission`, `ConfigLambdaPermissionLive` |
| starter-01, `template.yml#L430-L447` | 200 | ok: `AppFunctionErrorsAlarm`, `FunctionName` only |
| starter-01, `src/index.py#L54-L59` | 200 | ok: `except` and `"statusCode": 500` |
| template repo `70d3789`, tree | 200 (via 301) | n/a |
| template repo, `network/template-network-route53-cloudfront-s3-apigw.yml#L8` | 200 (via 301) | ok: `# Version: v0.2.1/2026-12-08` |
| template repo, same file `#L280` | 200 (via 301) | ok: `CloudFrontStaticFunctionViewerResponse` parameter |
| template repo, same file `#L840` | 200 (via 301) | ok: `FunctionARN: !Ref CloudFrontStaticFunctionViewerResponse` (viewer-response) |
| template repo, same file `#L884` | 200 (via 301) | ok: same, second behavior |
| SAM `v1.118.0`, `docs/safe_lambda_deployments.rst#L131-L148` | 200 | ok: version-scoped alarm with `Resource`, `FunctionName`, `ExecutedVersion`, period 60, threshold 0 |
| SAM `v1.118.0`, `docs/safe_lambda_deployments.rst#L150-L169` | 200 | ok: `CodeDeployHook_preTrafficHook`, `PutLifecycleEventHookExecutionStatus`, `lambda:InvokeFunction` |
| SAM `v1.118.0`, `docs/safe_lambda_deployments.rst#L313` | 200 | ok: role may invoke only functions prefixed `CodeDeployHook_` |
| SAM `v1.118.0`, `samtranslator/model/sam_resources.py#L1199-L1200` | 200 | ok: comment and `"function": lambda_alias or lambda_function` |
| AWS docs, CloudFront "Use managed response headers policies" | 200 | n/a: page loads (no redirect) and names `SecurityHeadersPolicy` |
| AWS docs, SAM "Deploying serverless applications gradually with AWS SAM" | 200 | n/a: page loads (no redirect) and covers deployment alarms and hooks |

**Finding for the owner (not changed).** `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` now redirects to `63Klabs/atlantis-sam-templates`. All five links in `REPORT-template-network.md` resolve through the redirect, so none is dead and none was edited. `git ls-remote` on the old name still returns the expected head. The old name is also used in `AGENTS.md`, `requirements.md`, `design.md`, and the `gh issue create -R` command in task 7.3. Whether to switch the Report links and the `-R` target to the new name is left to the owner.

### Template repository rename: links switched (task 7.1)

Checked 2026-12-22 (UTC). Read-only: `git ls-remote`, `curl` without `-L`, and `raw.githubusercontent.com` into `/tmp`. No `gh` call, no AWS command, nothing filed.

**Owner decision (task 5.2).** The template repository was renamed. `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` redirects to `63Klabs/atlantis-sam-templates`, and the owner chose to file the Network issue in the new name.

**Edit.** In `REPORT-template-network.md`, the five file and tree links (L8, L280, L840, L884, and the commit tree link) now use `https://github.com/63Klabs/atlantis-sam-templates/...`. The pinned SHA `70d37899b24a313ef3a2cb4e81ff59df714ff17f`, the path `templates/v2/network/template-network-route53-cloudfront-s3-apigw.yml`, and the line anchors are unchanged. The old name no longer appears in the file (`grep -c` gives 0).

**Checks before the edit.**

- `git ls-remote https://github.com/63Klabs/atlantis-sam-templates.git HEAD` returned `70d37899b24a313ef3a2cb4e81ff59df714ff17f`, the same head as the Upstream heads. It did not move.
- Each new link was fetched with `curl -s -o /dev/null -w '%{http_code} %{redirect_url}'` (no `-L`). The `blob` link for the file, with and without each of `#L8`, `#L280`, `#L840`, `#L884`, and the `tree` link, returned `200` with an empty redirect URL. Every link in the file, including the AWS documentation link and the starter issue link, also returned `200` with no redirect.
- The cited lines were read from `raw.githubusercontent.com/63Klabs/atlantis-sam-templates/70d37899.../templates/v2/network/template-network-route53-cloudfront-s3-apigw.yml`:

| Line | Content | Matches the Report |
|------|---------|--------------------|
| L8 | `# Version: v0.2.1/2026-12-08` | yes |
| L280 | `CloudFrontStaticFunctionViewerResponse:` (parameter) | yes |
| L840 | `FunctionARN: !Ref CloudFrontStaticFunctionViewerResponse` | yes |
| L884 | `FunctionARN: !Ref CloudFrontStaticFunctionViewerResponse` | yes |

- `grep -c ResponseHeadersPolicy` on the file at the pinned SHA gives 0, so the "no match" claim holds.

**Starter URL.** `<starter issue URL>` in the Context line was replaced with `https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18` (task 6.4). The placeholder no longer appears.

**Still to do (not part of task 7.1).** Task 7.2 and task 7.3 name the old repository (`gh issue list -R` and `gh issue create -R`). Use `63Klabs/atlantis-sam-templates` for both, as decided. `requirements.md`, `design.md`, `tasks.md`, and `AGENTS.md` were not edited and still carry the old name.

## Report notes (task 3.1)

`REPORT-starter-02.md` follows `design.md` Component 1 with these differences:

- The 14-day table link is `0-0-7-api-gateway-live-alias/ISSUE.md?plain=1#L29-L33` (header and three rows), not `#L29`, so the link shows the rows that carry the numbers.
- Section 3 points 2 and 5 cite the SAM reference `docs/safe_lambda_deployments.rst` at `v1.118.0` (L131 to L148, L150 to L169, L313) and keep the guide URL for the overview, as task 2.3 found. Point 5 states that the prefix limit belongs to the role SAM creates and that the starter passes its own `DeployRole` (`template.yml:462`). It does not say CodeDeploy runs the hook with `DeployRole`.
- Each cited starter and SAM line was re-read at the pinned SHAs and `v1.118.0` through `raw.githubusercontent.com` into a `mktemp -d` directory, which was deleted afterwards. No line differed from `design.md`.
- Section 1 adds the two figures behind the effect statement: 2,037 invocations of the function and none of the alias in the 14-day look-back (98 + 1 + 1,938), and 22 and 224 invocations in the 24-hour baseline.

## Task 3.3

`grep -n 'ReadLambdaPermission' REPORT-starter-02.md` found no match (exit 1); line 32 says the hand-written alias grant was deleted, and line 67 ("keeps its local deviation") concerns the steering deviation, so the body does not say this repository still keeps `ReadLambdaPermission` (Requirement 1.8). No edit to `REPORT-starter-02.md`.

## Identifier scan

### Before review (task 4.3)

Run 2026-12-22 (UTC), before the owner's review, from the spec directory: `grep -nE '[0-9]{12}|execute-api|arn:aws:|prod63k' REPORT-starter-02.md REPORT-template-network.md`. Read-only; neither Report file was changed by this task. The scan must be run again after any owner-requested change (task 5) and directly before each filing (tasks 6.2 and 7.3).

| Report file | Matching lines | Matches | Result |
|-------------|----------------|---------|--------|
| `REPORT-starter-02.md` | 1 (line 61) | 6 occurrences of one 12-digit run, all inside the starter-01 SHA | accepted, see below |
| `REPORT-template-network.md` | 0 | none (grep exit 1) | clean |

**Accepted matches.** Each is part of a 40-character commit SHA, the only match Requirement 4.2 accepts.

| File and line | Matched text | Containing SHA | Where it appears |
|---------------|--------------|----------------|------------------|
| `REPORT-starter-02.md:61` (6 occurrences) | `342237923479` | `e584eda9a5b09df87a34223792347994119f43fe` (starter-01 head) | the link text and URL of the starter-01 tree link (2 occurrences), and the URLs of the four starter-01 file links (4 occurrences), all in the section 5 table row |

**Check that nothing else matches.** The SHAs were replaced by a placeholder (`sed -E 's/\b[0-9a-f]{40}\b/<SHA>/g'`) and the scan was repeated on each file: no match remained in either file (exit 1 for both). `grep -oE '[0-9]{12}'` on `REPORT-starter-02.md` returns only `342237923479` (6 times); on `REPORT-template-network.md` it returns nothing. The other full SHAs in the two files were extracted and each checked for a 12-digit run; none contains one, so none is an accepted match:

| SHA | Role | 12-digit run |
|-----|------|--------------|
| `699e2b6b2f5039daa57736cfd3987ad15fe1b8b6` | Evidence commit | none |
| `aca0f3587bb2f41401686d2f53e2e0087d10712a` | starter-02 head | none |
| `fdeb1aec92cb9a2f1b482cf6b6c36944aef17df0` | starter-00 head | none |
| `70d37899b24a313ef3a2cb4e81ff59df714ff17f` | template repository head | none |
| `e584eda9a5b09df87a34223792347994119f43fe` | starter-01 head | `342237923479` (accepted) |

`execute-api`, `arn:aws:`, and `prod63k` have no match in either file. Removed matches: none, so no text changed.

### Before filing, starter (task 6.2)

Run 2026-12-22 (UTC), from the repository root, directly before `gh issue create`: `grep -nE '[0-9]{12}|execute-api|arn:aws:|prod63k' .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-starter-02.md`.

Identifier scan before filing, starter: 1 matching line (line 61), 6 occurrences of one 12-digit run (`342237923479`), all inside the accepted starter-01 commit SHA `e584eda9a5b09df87a34223792347994119f43fe`. No other match. With 40-character SHAs replaced by a placeholder, the scan finds nothing (0 matches). No text was removed or changed.

### After the link switch and starter URL (task 7.1), network

Run 2026-12-22 (UTC), from the spec directory, after the edits in task 7.1: `grep -nE '[0-9]{12}|execute-api|arn:aws:|prod63k' REPORT-template-network.md`.

Identifier scan after task 7.1, network: 0 matching lines (grep exit 1). The file holds one full SHA, `70d37899b24a313ef3a2cb4e81ff59df714ff17f` (6 occurrences), which has no 12-digit run. With 40-character SHAs replaced by a placeholder, the scan also finds nothing (0 matches). The added starter issue number (`18`) and the new repository name match nothing. No accepted match, no text removed. The scan runs again directly before filing (task 7.3).

### Before filing, network (task 7.3)

Run 2026-12-22 (UTC), from the spec directory, directly before `gh issue create`: `grep -nE '[0-9]{12}|execute-api|arn:aws:|prod63k' REPORT-template-network.md`. Also `grep -n '<starter issue URL>' REPORT-template-network.md` (grep exit 1, no match).

Identifier scan before filing, network: 0 matches (grep exit 1). The placeholder `<starter issue URL>` no longer appears in the file. No text was removed or changed.

### Requirement 4.3 read-through (before review)

Both bodies were read in full for stage names next to resource names, deployed ARNs, and log stream names. No text was changed.

- **Stage names.** The bodies say "three stages", "a PROD stage", "DEV and TEST", "one stage", and use "beta stage" and "prod stage" only as link labels for the two headings in the 0-0-7 `VERIFICATION.md`. None is combined with a deployed resource name, function name, stack name, or alias ARN.
- **Resource names.** The names that appear are the upstream starter's own template resources (`WebService`, `WebServiceErrorsAlarm`, `ConfigWebServiceLambdaPermission`, `ConfigWebServiceLambdaPermissionLive`, `DeployRole`, `AppFunctionErrorsAlarm`) and the CloudFormation parameter `CloudFrontStaticFunctionViewerResponse`. They are source names at the pinned upstream SHAs, not names of deployed resources.
- **ARNs.** Only template expressions such as `${WebService.Arn}` and `${<Function>.Alias}` and the placeholder `<Function>`. No deployed ARN, API id, or `execute-api` host.
- **Log streams.** None named. There is no reference to a log group or log stream.
- **Other values.** Invocation counts, the observed alarm timings (89 seconds, 18 seconds, 45 seconds), the 28 minute wait, the Lambda version numbers (48, 49, 76, 77), and the `ChangeSet [pipeline-changeset]` error text are measurements and a generic error message. None names an account, stage resource, or stack.

## Filed issues

| Title | Repository | URL | Date (UTC) |
|-------|------------|-----|------------|
| API calls bypass gradual deployment: the OpenAPI integration targets the function's unqualified ARN | `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs` | https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18 | 2026-12-22 |
| template-network-route53-cloudfront-s3-apigw: optional response headers policy for the static behaviors | `63Klabs/atlantis-sam-templates` | https://github.com/63Klabs/atlantis-sam-templates/issues/19 | 2026-12-22 (created 2026-12-22T00:23:10Z) |

The notes below the table cover each issue: the duplicate search, how it was filed, and the read-only check afterward.

### Duplicate search, starter (task 6.1)

- Date (UTC): 2026-12-22. Method: `gh issue list -R 63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs --state all --search '<terms>' --limit 20` (read-only; `gh` authenticated, Guard did not block).
- Terms searched, one query each: `alias unqualified`, `PermissionLive`, `ExecutedVersion`, `AutoPublishAlias`, `$LATEST`, plus `alias` and `gradual deployment`. Each returned no issues.
- Sanity check: an unfiltered `--state all` list returned 6 issues (#9, #10, #13, #14, #15, #17). None concerns the alias, the permission pair, or the rollback alarm. #14 (ingress standard), #10 (multi-function scaffolding), and #15 (CloudWatch Logs IAM action) are closed. Their bodies have no match for `alias`, `PermissionLive`, `ExecutedVersion`, `$LATEST`, `DeploymentPreference`, or `AutoPublish`.
- Result: no duplicate or likely duplicate. Nothing was created, commented on, or edited.

### Filing notes, starter (tasks 6.2 and 6.4)

Filed after the owner's explicit go-ahead for this issue. Command run from the repository root, with no labels and no assignee: `gh issue create -R 63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs --title '<title>' --body-file .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-starter-02.md`. `gh` was authenticated and the Guard did not block the call. The row is in the table at the top of this section.

Task 6.3 did not apply: `gh` was authenticated and the Guard did not block task 6.2, so no command was printed for the owner. Read-only `gh issue view 18 --json title,url,state,labels,assignees` confirmed the title matches, the state is OPEN, and there are no labels or assignees.

### Duplicate search, network (task 7.2)

- Date (UTC): 2026-12-22. Method: `gh issue list -R 63Klabs/atlantis-sam-templates --state all --search '<terms>' --limit 20` (read-only; `gh` authenticated). Per the owner's decision in this session, the repository is now named `63Klabs/atlantis-sam-templates`. The old name `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` redirects to it, so tasks 7.3 and 7.4 should use the new name.
- Terms searched, one query each: `response headers`, `ResponseHeadersPolicy`, `security headers`, `CSP`, `Content-Security-Policy`, `SecurityHeadersPolicy`. Each returned no issues.
- Sanity check: an unfiltered `--state all` list returned 18 issues (#1 to #18). The bodies and comments of #1 to #18 have no match for `response headers`, `ResponseHeadersPolicy`, `security headers`, `CSP`, `Content-Security`, or `SecurityHeadersPolicy` (a case-insensitive grep over `gh issue view --json title,body,comments` for each issue; #1, #2, #8, #9, #10, and #11 were also checked for `HSTS` and `X-Frame`). The nearest network-template issues are #9 (forward `CloudFront-Viewer-Address`), #10 (`ApiOriginProtection`, a request-side origin secret header), and #2 (`AllViewerExceptHostHeader`). All concern request headers and none concerns response headers.
- Result: no duplicate or likely duplicate. Nothing was created, commented on, or edited. No commit and no AWS command.

### Filing notes, network (tasks 7.3 and 7.4)

Filed after the owner's explicit go-ahead for this issue, in the renamed repository `63Klabs/atlantis-sam-templates` (the old name redirects there). Command run from the repository root, with no labels and no assignee: `gh issue create -R 63Klabs/atlantis-sam-templates --title '<title>' --body-file .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-template-network.md`. `gh` was authenticated and the Guard did not block the call. The row is in the table at the top of this section.

Task 6.3 did not apply: `gh` was authenticated and the Guard did not block task 7.3, so no command was printed for the owner. Read-only `gh issue view 19 -R 63Klabs/atlantis-sam-templates --json title,url,createdAt,labels,assignees` confirmed the title matches, `labels` is empty, and `assignees` is empty.

## Local record edits

### Diff check (task 8.3)

Read-only `git diff -- TODO.md .kiro/steering/openapi-spec-sync.md` against `HEAD` (`dc015ca`), checked 2026-12-22 (UTC). `openapi-spec-sync.md`: one added line, the sentence from `design.md` Component 5 with the starter issue URL (issues/18), no other change. `TODO.md`: the hunks from tasks 8.1 and 8.2 are the `[~]` to `[x]` change with both issue URLs on the 0-0-8 report entry, the ` Upstream request: https://github.com/63Klabs/atlantis-sam-templates/issues/19.` suffix on the Future "Security headers and CSP" entry, and the one new 0-0-9 line (plus its separating blank line, matching the blank-line-separated list there). The owner's earlier edits are intact: the two blank lines removed from the 0-0-8 list (before and after the `ReadLambdaPermission` entry), and the report entry's `[~]` marker, which `HEAD` has as `[ ]` and is now `[x]`. The line numbers from task 1.2 (report entry 15, `## 0-0-9` 17, Future entry 33) are consistent with that. No unexpected hunk. `git status --short` shows the same tracked changes as task 1.1 plus `.kiro/steering/openapi-spec-sync.md`. No edit to `TODO.md` or the steering file, no commit, no AWS command.

### Edits made by tasks 8.1 and 8.2

Line numbers checked 2026-12-22 (UTC) with `grep -n` on the working tree, after the edits. Nothing is committed: `TODO.md` and `.kiro/steering/openapi-spec-sync.md` are modified in the working tree against `HEAD` (`dc015ca`), and the spec directory is untracked. No AWS command was run.

| # | File and line | Task | Edit |
|---|---------------|------|------|
| 1 | `TODO.md:15` | 8.1 | In the `## 0-0-8` section, the `upstream-alias-integration-report` entry changed from `[ ]` (per `HEAD`; the working tree had `[~]`) to `[x]`, and the text ` - filed as <starter issue URL> and <network issue URL>` was appended, with the two filed URLs: `https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18` and `https://github.com/63Klabs/atlantis-sam-templates/issues/19`. |
| 2 | `TODO.md:35` | 8.1 | In the `## Future` section, the "Security headers and CSP" entry got the suffix ` Upstream request: https://github.com/63Klabs/atlantis-sam-templates/issues/19.` (the network issue URL) after its last sentence. No other text in the entry changed. |
| 3 | `TODO.md:25` (blank line at 26) | 8.1 | New line in the `## 0-0-9` section, an open `[ ]` item: remove the local deviation from the Atlantis permission-pair steering once upstream changes `atlantis-multi-resource-src.md`, linked to the starter issue (`.../atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18`). It lists the three Deviation notes to remove: the note in `.kiro/steering/openapi-spec-sync.md`, the `>!` comment above `ReadLambdaLogGroup` in `template.yml`, and the departure sentence in `docs/developer/gradual-deployment.md`. A blank line follows it, before `## 0-0-10`. |
| 4 | `.kiro/steering/openapi-spec-sync.md:147` | 8.2 | One sentence appended to the end of the `> **Note**` block that starts at line 143: `> The finding was reported upstream as https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18.` No rule changed. |

Line shifts from the numbers in `Local line re-check (task 1.2)`:

- The Future "Security headers and CSP" entry moved from `TODO.md:33` to `TODO.md:35`, because the new 0-0-9 line and its blank line were added above it.
- The steering Deviation note moved from `.kiro/steering/openapi-spec-sync.md:143-146` to `143-147`, because of the appended sentence.
- The `## 0-0-9` heading stays at `TODO.md:17`.

Files touched by this spec outside its directory: `TODO.md` and `.kiro/steering/openapi-spec-sync.md`, nothing else. `template.yml` and `docs/developer/gradual-deployment.md` still carry their Deviation notes; line 3 of the table only schedules their removal.

Nothing is committed and nothing is pushed.

## Version lookup (task 9.1)

Checked 2026-12-22 (UTC) against `CHANGELOG.md`: `## v0.0.8 (unreleased)` (line 8) is the newest heading and the only `(unreleased)` heading (`grep -c` gives 1; the next heading is `## v0.0.7 (2026-11-12)`). No changelog entry added, because filing a report changes no behaviour (PLAN.md section 6); `CHANGELOG.md` is unchanged (`git status --short -- CHANGELOG.md` is empty).

## Final check (task 9.2)

Run 2026-12-22 (UTC) at the repository root. Read-only: `git status --short`, `git diff --stat`, `git diff --name-only`, `git ls-files --others --exclude-standard`, and a read of the steering diff. No commit, no AWS command, no file changed except this section.

`git status --short` now:

```text
 M .kiro/specs/0-0-8-agent-deploy-kit/tasks.md
 M .kiro/specs/0-0-8-agent-deploy-kit/tasks.meta.json
 M .kiro/steering/openapi-spec-sync.md
 M TODO.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/PLAN.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/RECORD.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-starter-02.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-template-network.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/design.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/requirements.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/tasks.md
?? .kiro/specs/0-0-8-upstream-alias-integration-report/tasks.meta.json
```

`git diff --stat` shows 4 files changed, 26 insertions, 5 deletions: the two `0-0-8-agent-deploy-kit` files (`tasks.md` 2 lines, `tasks.meta.json` 20 lines added), `.kiro/steering/openapi-spec-sync.md` (1 line added), and `TODO.md` (8 lines changed).

| Check | Result |
|-------|--------|
| New tracked changes compared with task 1.1 | Only `.kiro/steering/openapi-spec-sync.md` (task 8.2). `TODO.md` was already modified at task 1.1 and has the task 8.1 edits on top. As expected. |
| New untracked files | Only in the spec directory: `RECORD.md`, `REPORT-starter-02.md`, `REPORT-template-network.md`. The other five were present at task 1.1. As expected. |
| Untracked files outside the spec directory | None (`git ls-files --others --exclude-standard` lists only spec directory paths). |
| `ISSUE.md` in the spec directory | Unchanged. It is tracked (`git ls-files --error-unmatch` succeeds), and `git diff --stat` and `git status --short` for it are empty. |
| `CHANGELOG.md` | Unchanged. `git diff --stat` and `git status --short` are empty. |
| `application-infrastructure/` | Unchanged. `git diff --stat` and `git status --short` are empty. Ignored build output (`node_modules/`, `__pycache__/`, generated `config/` directories, `release-version.js`) shows only under `--ignored` and is not tracked. |
| `.kiro/specs/0-0-8-agent-deploy-kit` | No different in kind from task 1.1: the same two files (`tasks.md`, `tasks.meta.json`), both ` M`, no added, deleted, or untracked file under that directory. The task 1.1 record has the file list and status codes but no line counts, so only the kind is compared. This spec did not edit either file. |
| `.kiro/steering/openapi-spec-sync.md` | One added line, the upstream issue sentence from task 8.2. No rule changed. |

Result: the working tree matches the expectation. Nothing is committed and nothing is pushed.

## Temporary clones (task 9.3)

Checked 2026-12-22 (UTC). Read-only: `ls`, `find`, and `git status`. Nothing was deleted, because no Temporary clone remains. No commit, no AWS command.

- **`mktemp -d` directories.** `ls -d /tmp/tmp.*` finds nothing, and `$TMPDIR` is unset, so the default `/tmp` is the only location. `$HOME/tmp.*` also finds nothing.
- **Clones.** `find /tmp /var/tmp -maxdepth 4 -name .git` finds only three directories under `/tmp/pytest-of-devuser/` (`pytest-91` to `pytest-93`, `test_reads_main_feature_detach0`). They belong to the Python test runs, not to this spec, and were left alone. `find /tmp -maxdepth 2 -name .git -newermt '2026-12-21'` finds nothing.
- **Names.** No directory in `/tmp` or `/var/tmp` (depth 2) has a name matching `*atlantis*`, `*starter*`, `*serverless-application-model*`, `sam*`, `*clone*`, or `*upstream*`.
- **Downloads.** Nothing in `/tmp` or `/var/tmp` was modified after 2026-12-21 18:30, so none of this spec's work on 2026-12-22 left a file there. The directories named `/tmp/tmp<random>` (Python `tempfile` style) predate this spec and were left alone. `/tmp/atl-tpl` (six template YAML files, no `.git`, dated 2026-12-19) also predates this spec and was left alone.
- **Repository.** `git status --short` shows no stray directory: the only untracked paths are the spec directory files listed in task 9.2, and `find . -name .git` (excluding the root `.git` and `node_modules`) finds no nested clone.

Result: no Temporary clone remains, and no directory was deleted.
