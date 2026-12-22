# Design Document

## Overview

Two issue bodies are written as files in this spec directory, checked against the current upstream code, scanned for identifiers, reviewed by the owner, filed with `gh`, and recorded in `RECORD.md`, `TODO.md`, and `openapi-spec-sync.md`.

Sources: [requirements.md](requirements.md) (Requirements 1 to 7), [PLAN.md](PLAN.md) (Decisions 1 to 7).

### Design principles

1. **Lead with the defect and the change.** Each section of a body opens with one sentence on what the upstream file does and one on the suggested change. Evidence follows.
2. **Every claim has a link.** Upstream lines link by commit permalink; this repository's evidence links to the Evidence commit.
3. **Facts, not identifiers.** Times, counts, and statuses are kept; resource names, stage URLs, ARNs, and account IDs are not.
4. **Nothing public without a go-ahead.** The filing step is gated per issue.

### Re-check at design time (2026-12-21, `dev` at `dc015ca`)

| Item | Found |
|------|-------|
| Upstream heads | As in the Glossary of `requirements.md`. Starter-02 `HEAD` equals tag `v0.0.49` |
| Starter-02 lines | OpenAPI URI `template-openapi-spec.yml:29`, `:47`; `AutoPublishAlias` `template.yml:457`; `DeploymentPreference` `:459` to `:466`, `Role` `:462`; permission comments `:624` to `:628`; unqualified grant `:632` to `:638`; comment `:642`; `PermissionLive` `:643` to `:650`; alarm `:667` to `:684` (threshold `:675`, period `:676`); handler `src/lambda/web-service/index.js:69` to `:75`; routes `routes/index.js:73` to `:75`; steering `atlantis-multi-resource-src.md:233`, `:238`, `:240` |
| Starter-00 lines | `AutoPublishAlias` `:325`; `DeploymentPreference` `:326` to `:334`; permissions `:397` to `:423`; alarm `:427` to `:444`; handler `src/index.js:42` to `:47` |
| Starter-01 lines | `AutoPublishAlias` `:329`; `DeploymentPreference` `:330` to `:338`; permissions `:400` to `:426`; alarm `:430` to `:447`; handler `src/index.py:54` to `:59` |
| Network template | `templates/v2/network/template-network-route53-cloudfront-s3-apigw.yml`: version `:8` (`v0.2.1/2026-12-08`); parameter `:280`; uses `:840` and `:884`; 0 matches for `ResponseHeadersPolicy` |
| SAM source | `v1.118.0`, `samtranslator/model/sam_resources.py:1199` to `:1200` |
| Local Deviation notes | `openapi-spec-sync.md:143` to `:146`; `template.yml:2143` to `:2149`; `docs/developer/gradual-deployment.md:145` |
| `TODO.md` | Uncommitted owner edits present. The report entry is in the 0-0-8 section, marked `[~]`; the "Security headers and CSP" entry is in the Future section; the 0-0-9 section starts with `Target: Late December 2026` |
| Working tree | Tracked changes in `TODO.md` and two `0-0-8-agent-deploy-kit` files, not made by this spec. They are left alone |

## Components

### 1. Starter issue (`REPORT-starter-02.md`, Requirement 1)

**Repository:** `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs`
**Title:** `API calls bypass gradual deployment: the OpenAPI integration targets the function's unqualified ARN`

Links below use these prefixes. `S2`, `S0`, and `S1` are `https://github.com/63Klabs/<starter repository>/blob/<upstream head>/`. `E` is `https://github.com/63Klabs/atlantis-mcp/blob/699e2b6b2f5039daa57736cfd3987ad15fe1b8b6/`. Markdown files are linked with `?plain=1` when a line anchor is used.

| Section | Content | Links |
|---------|---------|-------|
| Summary | Three sentences: this repository (an Atlantis MCP server built from this starter) found that its API ran `$LATEST` while CodeDeploy shifted an alias nothing called, with no error; the cause is the starter's integration URI; the issue also covers the permission pair and the rollback alarm, and lists rollout notes | none |
| 1. The OpenAPI integration targets the unqualified ARN | What: `${WebService.Arn}` in the integration URI, while the function sets `AutoPublishAlias` and a `DeploymentPreference`. Effect here: in a 14-day look-back and in a 24-hour baseline on the day of the change, the alias served no invocations; on the stage with no traffic in the baseline, the integration URI showed the same. Fix verified here: `${<Function>.Alias}` in the OpenAPI file; SAM resolves it to the alias resource, and it works inside `AWS::Include`; `UPDATE_COMPLETE` on three stages on 2026-10-28. The comments at `:624` to `:628` and `:642` say both grants are needed and that traffic shifts to `$LATEST`; CodeDeploy moves the alias between two published versions and never routes to `$LATEST`. Suggested change: use `.Alias` when `AutoPublishAlias` is set; add a test that fails when an aliased function is referenced through `.Arn` in the OpenAPI file, and when an `AWS::Lambda::Permission` targets an aliased function without a qualifier. **Migration notes:** on a PROD stage, the first deploy with the new URI runs the whole shift before the REST API updates (about 28 minutes here), and the API still calls `$LATEST` during that deploy; `PermissionLive` is deleted in cleanup after the REST API and stage updates, so no request found the alias without a grant | `S2 template-openapi-spec.yml#L29`, `#L47`; `S2 template.yml#L457-L466`, `#L624-L650`; `E .kiro/specs/0-0-7-api-gateway-live-alias/ISSUE.md?plain=1#L29`; `E ...0-0-7.../VERIFICATION.md#baseline-before-the-migration-deploy`, `#migration-deploy-results`, `#open-runtime-items-settled`; `E application-infrastructure/template-openapi-spec.yml#L65`; `E application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js` |
| 2. The hand-written grants are not needed once the integration targets the alias | Mechanism: when `AutoPublishAlias` is set, SAM connects every event source to the alias, so each `Api` event yields an `AWS::Lambda::Permission` on the alias scoped to its method and path. Both starter grants use `${WebApi}/*`, which covers every method, path, and stage. Suggested order: switch the URI and drop `PermissionLive` in one change; drop the unqualified grant one release later, so a revert of the URI still has a grant. This repository did exactly that (v0.0.7, then v0.0.8), and read-only checks after each deploy passed on all three stages. Exception: an OpenAPI operation that targets the function without a matching `Api` event gets no SAM grant and still needs a hand-written one, on the alias. Steering change: the same, in `atlantis-multi-resource-src.md` (the "ApiGateway Permission to Invoke" row and the per-function list) | SAM `https://github.com/aws/serverless-application-model/blob/v1.118.0/samtranslator/model/sam_resources.py#L1199-L1200`; `S2 template.yml#L624-L650`; `S2 .kiro/steering/atlantis-multi-resource-src.md?plain=1#L233-L240`; `E ...0-0-7.../VERIFICATION.md#beta-stage-results-2026-10-28-utc`, `#prod-stage-results-2026-10-28-utc`; `E .kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md#stage-checks` |
| 3. The rollback alarm watches the whole function | Finding 5 points 1 to 6 as in `ISSUE.md`. Drill times are labelled "single observed times, not guarantees". Point 6 suggests the version-scoped alarm in the deployment group, the function-wide alarm for notification only, and a PreTraffic hook for failures the handler turns into HTTP 500 | `S2 template.yml#L459-L466`, `#L667-L684`; `S2 application-infrastructure/src/lambda/web-service/index.js#L69-L75`; `S2 .../routes/index.js#L73-L75`; SAM guide URL; `E .kiro/specs/0-0-8-version-scoped-rollback-alarms/VERIFICATION.md#drill` |
| 4. Rollout notes for the deployment docs | After CodeDeploy stopped a shift on an alarm, the stack ended `UPDATE_ROLLBACK_COMPLETE`, and retrying the failed Deploy stage returned `ChangeSet [pipeline-changeset] does not exist (ChangeSetNotFound)`; a new pipeline execution worked (seen once). The rollback deletes the candidate Lambda version, so the next version number skips it (seen twice) | `E ...0-0-7.../VERIFICATION.md#restore`; `E ...0-0-8-version-scoped-rollback-alarms/VERIFICATION.md#restore` |
| 5. Same pattern elsewhere | Starters 00 and 01 have the same permission pair with the same comments, the same function-wide alarm in `DeploymentPreference`, and a handler that returns HTTP 500 on any exception. They have no OpenAPI `DefinitionBody`, so SAM builds the integration from the `Api` event and targets the alias: section 1 does not apply, sections 2 and 3 do. Checked by reading the files, not by deploying | `S0 application-infrastructure/template.yml#L325-L334`, `#L397-L423`, `#L427-L444`, `S0 application-infrastructure/src/index.js#L42-L47`; `S1 application-infrastructure/template.yml#L329-L338`, `#L400-L426`, `#L430-L447`, `S1 application-infrastructure/src/index.py#L54-L59` |
| Evidence | One sentence: the linked records are this repository's verification files; they include the commands and the full results | none |
| Closing | Whether and how to change the starter and steering is the owners' decision. This repository keeps its local deviation from the steering until they respond | none |

### 2. Network issue (`REPORT-template-network.md`, Requirement 2)

**Repository:** `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments`
**Title:** `template-network-route53-cloudfront-s3-apigw: optional response headers policy for the static behaviors`

`T` is `https://github.com/63Klabs/atlantis-cfn-template-repo-for-serverless-deployments/blob/70d37899b24a313ef3a2cb4e81ff59df714ff17f/templates/v2/network/template-network-route53-cloudfront-s3-apigw.yml`.

| Part | Content | Links |
|------|---------|-------|
| What | `v0.2.1/2026-12-08` defines no response headers policy and no parameter for one, so a stack built from it sends no `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, or `Referrer-Policy` | `T#L8` |
| Current route | `CloudFrontStaticFunctionViewerResponse` takes one CloudFront Function ARN; each application must write, deploy, and pay per request for its own function | `T#L280`, `#L840`, `#L884` |
| Request | An optional parameter that attaches a response headers policy to the static behaviors, accepting a custom policy ID or a managed policy such as `SecurityHeadersPolicy`; empty default, so existing stacks do not change | CloudFront managed response headers policies: `https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html` |
| Context | Found while pinning the sign-in pages' CDN script in this repository; related starter issue (added at filing, Requirement 5.6) | Starter issue URL |
| Closing | Whether and how to change the template is the owners' decision | none |

### 3. Checks before review and filing (Requirements 3 and 4)

1. **Upstream heads.** `git ls-remote https://github.com/63Klabs/<repository>.git HEAD` for each of the four repositories, plus `refs/tags/v0.0.*` for starter-02. If a head differs from the Glossary, shallow-clone that repository into `mktemp -d`, re-run the line searches behind the re-check table, update text and permalinks, then delete the directory.
2. **SAM guide.** Read the guide (Requirement 3.2). Confirm the `ExecutedVersion` dimension with `!GetAtt <Function>.Version.Version` and the `CodeDeployHook_` prefix. If either changed, reword Finding 5.2 or 5.5.
3. **Permalinks.** For each `E` link, fetch the page and confirm it is found. For a link with a heading anchor, confirm the heading exists in the file at the Evidence commit (`git show 699e2b6:<path> | grep '^#'`). The anchors used are lower case, with punctuation other than hyphens removed and spaces turned into hyphens.
4. **Identifier scan.** `grep -nE '[0-9]{12}|execute-api|arn:aws:|prod63k' REPORT-*.md`. Expected match: the starter-01 commit SHA `e584eda9a5b09df87a34223792347994119f43fe`, which contains a run of 17 digits. Every other match is removed.

### 4. Review and filing (Requirement 5)

1. Show the owner one body at a time, with its title and repository, and wait for a go-ahead for that issue.
2. On a go-ahead: `gh issue list -R <repository> --state all --search '<two or three key terms>' --limit 20`. Key terms: starter issue `alias unqualified`, `PermissionLive`, `ExecutedVersion`; network issue `response headers`, `ResponseHeadersPolicy`. Stop on a likely duplicate.
3. Repeat the Identifier scan, then run `gh issue create -R <repository> --title '<title>' --body-file <report file>`.
4. File the starter issue first. Before filing the network issue, add the starter issue URL to its Context line.
5. If the Guard blocks a `gh` call, print the full command for the owner and wait for the URL.

### 5. Record (Requirement 6)

**`RECORD.md`** headings: `Upstream heads` (the commits checked and whether they moved), `SAM guide`, `Permalinks`, `Identifier scan` (per file, before review and before filing), `Filed issues` (table: title, repository, URL, date in UTC), `Local record edits`.

**`TODO.md`** (exact edits; nothing else on the file changes):

- 0-0-8 report entry: `[~]` becomes `[x]`, and ` - filed as <starter issue URL> and <network issue URL>` is appended.
- Future "Security headers and CSP" entry: ` Upstream request: <network issue URL>.` is appended.
- New line at the end of the 0-0-9 list: `- [ ] Remove the local deviation from the Atlantis permission-pair steering once upstream changes atlantis-multi-resource-src.md (<starter issue URL>): the note in .kiro/steering/openapi-spec-sync.md, the >! comment above ReadLambdaLogGroup in template.yml, and the departure sentence in docs/developer/gradual-deployment.md`, with the file names in backticks.

**`openapi-spec-sync.md`**: append to the note, as its last line: `> The finding was reported upstream as <starter issue URL>.`

## Error handling

| Situation | Action |
|-----------|--------|
| An upstream head moved and a cited line no longer shows the defect | Remove or reword that claim, tell the owner which, and re-scan |
| Upstream already fixed a finding | Drop it from the body and note it in `RECORD.md` |
| A permalink to this repository does not resolve | Replace it with a summary of the evidence (Requirement 3.3) |
| A likely duplicate issue exists | Stop and ask the owner whether to comment there instead |
| `gh` is not authenticated or the Guard blocks it | Print the command for the owner (Requirement 5.5) |
| The owner declines one issue | File the other only, and record the decision in `RECORD.md` |

## Security considerations

- The bodies are public. The Identifier scan runs twice, and the bodies quote only placeholders such as `${WebService.Arn}`, never a deployed value.
- None of the findings is an exploitable weakness, so a public issue is appropriate (PLAN.md section 4.1).
- Upstream clones are read-only, made into a temporary directory, and deleted afterwards. No credentials are used for them.
- The agent does not work around the Guard.

## Requirement traceability

| Requirement | Design |
|-------------|--------|
| 1 | Component 1 |
| 2 | Component 2 |
| 3 | Component 3, steps 1 to 3 |
| 4 | Component 3, step 4; Component 4, step 3 |
| 5 | Component 4 |
| 6 | Component 5 |
| 7 | Principles, Security considerations, Component 5 |
