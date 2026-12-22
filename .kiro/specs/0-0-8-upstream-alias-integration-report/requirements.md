# Requirements Document

## Introduction

This feature sends the report drafted in [ISSUE.md](ISSUE.md) to the Atlantis project as two GitHub issues: one in the starter repository `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs` and one in the template repository `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments`. The text is corrected against the current upstream code and this repository's records, carries no account or API identifiers, and links its evidence by permalink. The agent files each issue only after the owner approves it, then records the issue URLs in this repository. No application code, template, test, or deployed stage changes.

[PLAN.md](PLAN.md) holds the evidence, the review, and the locked Decisions 1 to 7 (PLAN.md section 9). PLAN.md is the source of truth where the two differ.

### Guiding constraints

1. **Report only.** This repository edits no upstream template, starter, or upstream-managed steering (`AGENTS.md` section 2.1).
2. **Public text, no identifiers.** Issue bodies contain no account IDs, ARNs of deployed resources, REST API IDs, stage hostnames, or alarm physical names (PLAN.md section 6).
3. **Owner approval before anything public.** Each issue is filed only after an explicit go-ahead for that issue (Decision 5).
4. **No AWS call, no commit, no push.** The agent runs no AWS command, sends no request to a stage, and leaves every local change uncommitted for the owner.

### Decisions carried forward from PLAN.md

| # | Decision | Requirements |
|---|----------|--------------|
| 1 | One issue per upstream repository: the starter issue (Findings 1, 2, 5, with 3.1 as migration notes) and the network template issue (Finding 4) | 1, 2 |
| 2 | Finding 3.2 and 3.3 go into the starter issue as rollout notes for the deployment docs | 1 |
| 3 | Starters 00 and 01 appear in a "Same pattern elsewhere" section of the starter issue, marked as checked by reading | 1 |
| 4 | Suggest removing both hand-written grants in order, with the N2 exception | 1 |
| 5 | The agent files with `gh issue create` after a per-issue go-ahead and a duplicate search; if the agent-deploy guard blocks the call, the agent prints the command for the owner | 5 |
| 6 | Short `requirements.md`, `design.md`, and `tasks.md` | All |
| 7 | Add a `TODO.md` line under 0-0-9 for removing the local deviation notes once upstream changes the steering | 6 |

### Differences from PLAN.md

- **Title is not in the body file.** PLAN.md section 6, step 1, puts the title on the first line of each report file. `gh issue create --body-file` would then repeat it as the first line of the body. Each report file therefore holds only the body, and the titles are fixed in `design.md` and recorded in `RECORD.md`.
- **Template comment lines.** PLAN.md cites `template.yml:2142` to `:2149`. On `dev` at `dc015ca` the comment block is `template.yml:2143` to `:2149`, directly above `ReadLambdaLogGroup` at `:2153`.

### Additions beyond PLAN.md

- **Finding 5.4 also applies to starters 00 and 01.** A second read-only check on 2026-12-21 found that their handlers also catch every exception and return HTTP 500 (starter-00 `src/index.js:42` to `:47`, starter-01 `src/index.py:54` to `:59`). The "Same pattern elsewhere" section says so.
- **SAM source pinned to a release.** The mechanism in Finding 2 is cited at SAM `v1.118.0`, `samtranslator/model/sam_resources.py:1199` to `:1200`, the newest release on 2026-12-21.
- **No commit by the agent.** PLAN.md does not say who commits. Guiding constraint 4 follows the practice of `0-0-8-remove-read-lambda-permission`.

## Glossary

- **System**: this feature as a whole: the two report files, the filing step, `RECORD.md`, and the local record edits.
- **Starter issue**: the GitHub issue filed in `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs`.
- **Network issue**: the GitHub issue filed in `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments`.
- **Report files**: `REPORT-starter-02.md` and `REPORT-template-network.md` in this spec directory. Each holds one issue body.
- **Evidence commit**: `699e2b6b2f5039daa57736cfd3987ad15fe1b8b6`, the commit on `main` that holds every spec record the bodies link to.
- **Upstream heads**: the commits checked on 2026-12-21: starter-02 `aca0f3587bb2f41401686d2f53e2e0087d10712a` (tag `v0.0.49`), starter-00 `fdeb1aec92cb9a2f1b482cf6b6c36944aef17df0`, starter-01 `e584eda9a5b09df87a34223792347994119f43fe`, template repository `70d37899b24a313ef3a2cb4e81ff59df714ff17f`.
- **Identifier scan**: a search of a Report file for the pattern `[0-9]{12}|execute-api|arn:aws:|prod63k`.
- **Deviation notes**: the note under "Integration Targets and Lambda Permissions" in `.kiro/steering/openapi-spec-sync.md` (lines 143 to 146), the `>!` comment block in `application-infrastructure/template.yml` (lines 2143 to 2149), and the departure sentence in `docs/developer/gradual-deployment.md` (line 145).
- **Guard**: the agent-deploy PreToolUse hook that intercepts some remote commands.
- **Owner**: the repository owner. **Agent**: the agent that executes `tasks.md`.

## Requirements

### Requirement 1: Starter issue body

**User Story:** As a maintainer of the Atlantis starters, I want one issue that shows what the starter does, what it causes, and what to change, with evidence I can open, so that I can decide on the change without asking for details.

#### Acceptance Criteria

1. THE System SHALL write `REPORT-starter-02.md` with these sections, in this order: Summary; 1. The OpenAPI integration targets the unqualified ARN; 2. The hand-written grants are not needed once the integration targets the alias; 3. The rollback alarm watches the whole function; 4. Rollout notes for the deployment docs; 5. Same pattern elsewhere; Evidence; and a closing paragraph.
2. Section 1 SHALL cite the starter at tag `v0.0.49` with file and line permalinks, state the effect observed here in the reworded form from PLAN.md section 6 (a 14-day look-back and a 24-hour baseline, with the no-traffic stage shown by its integration URI), describe the `${<Function>.Alias}` fix and where it was verified, point out the inaccurate comments at `template.yml:624` to `:628` and `:642`, suggest a guard test by its two checks, and include the migration notes from Finding 3.1.
3. Section 2 SHALL name the mechanism (SAM connects event sources to the alias when `AutoPublishAlias` is set), suggest the order (switch the URI and drop `PermissionLive` in one change; drop the unqualified `${WebApi}/*` grant one release later), cite this repository's two-step result, state the N2 exception (an OpenAPI operation with no matching `Api` event still needs a hand-written alias grant), and name the steering change in `atlantis-multi-resource-src.md`.
4. Section 3 SHALL carry Finding 5 points 1 to 6 with starter line permalinks, and SHALL present the drill times as single observations, not guarantees.
5. Section 4 SHALL carry Finding 3.2 (one observation) and Finding 3.3 (two observations).
6. Section 5 SHALL list, for starters 00 and 01, the permission pair, the function-wide alarm, and the catch-all handler with line permalinks, SHALL state that the alias problem of section 1 does not apply because they build the integration from the `Api` event, and SHALL state that they were checked by reading, not by deploying.
7. THE closing paragraph SHALL state that the change is the owners' decision and that this repository keeps its local deviation until they respond.
8. THE body SHALL NOT state that this repository still keeps `ReadLambdaPermission`.

### Requirement 2: Network issue body

**User Story:** As a maintainer of the Atlantis network template, I want a precise request for response headers policy support, so that applications can send security headers without writing their own CloudFront Function.

#### Acceptance Criteria

1. THE System SHALL write `REPORT-template-network.md` with Finding 4: the template and version (`template-network-route53-cloudfront-s3-apigw.yml`, `v0.2.1/2026-12-08`), the missing headers, the current only route (`CloudFrontStaticFunctionViewerResponse`, with line permalinks for the parameter and its two uses), and the request.
2. THE request SHALL ask for an optional parameter that attaches a response headers policy to the static behaviors, accepting a custom policy ID or a managed policy such as `SecurityHeadersPolicy`, with an empty default so existing stacks do not change.
3. THE body SHALL end with the same closing sentence as Requirement 1.7, adapted to the template.

### Requirement 3: Accuracy at filing time

**User Story:** As the owner, I want every cited version, line, and link to be correct on the day the issues are filed, so that the report is not dismissed for stale details.

#### Acceptance Criteria

1. WHEN the Report files are ready for review, THE Agent SHALL compare each upstream repository's current `HEAD` with the Upstream heads. IF a head moved, THEN THE Agent SHALL re-check every cited line in that repository and update the text and permalinks to the new commit.
2. THE Agent SHALL re-read the SAM gradual deployment guide (`https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html`) and confirm the version-scoped alarm pattern and the `CodeDeployHook_` naming that Finding 5.2 and 5.5 state.
3. THE Agent SHALL open each permalink to this repository at the Evidence commit on GitHub. IF a link does not resolve, THEN THE Agent SHALL replace it with a short summary of the evidence in the body and record the replacement in `RECORD.md`.
4. Every link to an upstream file SHALL pin a commit, not a branch.
5. THE Agent SHALL record the result of each check in `RECORD.md`.

### Requirement 4: No identifiers in public text

**User Story:** As the owner, I want the public issues to carry no account or deployment identifiers, so that filing them adds nothing to what is already published.

#### Acceptance Criteria

1. THE Agent SHALL run the Identifier scan on each Report file before the owner's review and again directly before filing.
2. WHEN the scan matches, THE Agent SHALL remove the match from the body. A 40-character commit SHA that contains a 12-digit run is the only accepted match, and THE Agent SHALL record each accepted match in `RECORD.md`.
3. THE bodies SHALL NOT quote stage names together with resource names, deployed ARNs, or log stream names.

### Requirement 5: Review and filing

**User Story:** As the owner, I want to approve each issue before it is public, so that I control what this repository says upstream.

#### Acceptance Criteria

1. THE Agent SHALL present each Report file with its title and target repository and SHALL wait for an explicit go-ahead for that issue. A go-ahead for one issue SHALL NOT count for the other.
2. WHEN the owner asks for changes, THE Agent SHALL apply them, repeat the Identifier scan, and ask again.
3. WHEN a go-ahead is given, THE Agent SHALL search the target repository's open and closed issues for a duplicate. IF a likely duplicate exists, THEN THE Agent SHALL stop and show it to the owner.
4. THE Agent SHALL file with `gh issue create -R <repository> --title <title> --body-file <report file>`, with no labels and no assignee.
5. IF the Guard blocks the command, THEN THE Agent SHALL print the exact command for the owner and SHALL NOT try another way around the Guard.
6. THE Agent SHALL file the Starter issue first, so the Network issue can link to it.

### Requirement 6: Record in this repository

**User Story:** As a maintainer of this repository, I want the issue URLs recorded where the follow-up work is tracked, so that the local deviation is removed when upstream acts.

#### Acceptance Criteria

1. THE System SHALL write `RECORD.md` in this spec directory with the title, repository, URL, and filing date of each issue, the upstream heads used, and the results of Requirements 3 and 4.
2. THE System SHALL update the `upstream-alias-integration-report` entry in the 0-0-8 section of `TODO.md`: mark it done and append the two issue URLs.
3. THE System SHALL append the Network issue URL to the "Security headers and CSP" entry in the Future section of `TODO.md`.
4. THE System SHALL add one line under the 0-0-9 section of `TODO.md`: remove the Deviation notes once upstream changes `atlantis-multi-resource-src.md`, with a link to the Starter issue.
5. THE System SHALL add one sentence with the Starter issue link to the note in `.kiro/steering/openapi-spec-sync.md`, and SHALL NOT change any rule in that file.
6. THE System SHALL change no other line in `TODO.md`, and SHALL NOT discard or reformat the owner's uncommitted edits in it.

### Requirement 7: Boundaries

**User Story:** As the owner, I want this work to stay inside its scope, so that nothing else in the repository changes.

#### Acceptance Criteria

1. THE System SHALL NOT edit `ISSUE.md`, `CHANGELOG.md`, any file under `application-infrastructure/`, or any upstream repository.
2. THE System SHALL NOT edit the Deviation notes in `template.yml` or `docs/developer/gradual-deployment.md`.
3. THE Agent SHALL run no AWS command, send no request to a deployed stage, make no commit, and push no branch.
4. THE Agent SHALL clone upstream repositories only into a temporary directory outside this repository, read-only, and delete it afterwards.
5. WHEN the work is complete, THE tracked changes SHALL be limited to `TODO.md` and `.kiro/steering/openapi-spec-sync.md`, and the untracked files to this spec directory, apart from changes that existed before the work started.
