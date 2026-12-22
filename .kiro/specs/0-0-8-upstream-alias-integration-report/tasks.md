# Implementation plan

Run the tasks in order. Each task cites the `design.md` component it implements and the requirements it satisfies. The agent runs no AWS command, sends no request to a deployed stage, commits nothing, and pushes nothing (Requirement 7.3). Filing waits for the owner's go-ahead per issue (task 5).

## Notes

- **Spec directory** is `.kiro/specs/0-0-8-upstream-alias-integration-report/`. **Report files**, **Evidence commit**, **Upstream heads**, **Identifier scan**, and **Deviation notes** are defined in the Glossary of `requirements.md`.
- **Temporary clone** means a shallow, read-only HTTPS clone into a directory from `mktemp -d` outside the repository, deleted at the end of the task that made it.
- Record every check in `RECORD.md` in the spec directory, under the headings from `design.md` Component 5.

## Tasks

- [x] 1. Confirm the starting state
  - [x] 1.1 Run `git status --short` at the repository root and record the output in `RECORD.md`. Tracked changes in `TODO.md` and in `.kiro/specs/0-0-8-agent-deploy-kit/` existed before this spec. Leave them alone; do not stash, reset, or reformat them.
  - [x] 1.2 Confirm the local lines from the `design.md` re-check table: the Deviation notes, the 0-0-8 report entry and the Future "Security headers and CSP" entry in `TODO.md`, and the start of the 0-0-9 list. If a line moved, update the re-check table before going on.
  - [x] 1.3 Create `RECORD.md` with the headings from `design.md` Component 5, empty.
  - _Requirements: 6.6, 7.5_

- [x] 2. Check upstream and sources (`design.md` Component 3, steps 1 to 3)
  - [x] 2.1 Compare each upstream repository's `HEAD` with the Upstream heads, and list starter-02's `v0.0.*` tags. Record the result.
  - [x] 2.2 If a head moved, make a Temporary clone of that repository, repeat the line searches behind the re-check table, and update the table and the link prefixes in `design.md`. If a finding no longer holds, stop and tell the owner before writing the bodies.
  - [x] 2.3 Read the SAM gradual deployment guide and confirm the version-scoped alarm pattern and the `CodeDeployHook_` prefix. Record what the guide says, in one line each.
  - [x] 2.4 For each heading anchor used in `design.md`, confirm the heading exists at the Evidence commit with `git show 699e2b6:<path> | grep '^#'`. Record the result.
  - _Requirements: 3.1, 3.2, 3.4, 3.5, 7.4_

- [x] 3. Write the Report files (`design.md` Components 1 and 2)
  - [x] 3.1 Write `REPORT-starter-02.md` with the sections, content, and links from Component 1, in that order. Body only; the title is not in the file. Use full commit SHAs in every link.
  - [x] 3.2 Write `REPORT-template-network.md` from Component 2. Leave the starter issue URL in its Context line as the placeholder `<starter issue URL>`.
  - [x] 3.3 Confirm the starter body does not say this repository still keeps `ReadLambdaPermission`: `grep -n 'ReadLambdaPermission' REPORT-starter-02.md` may match only the text about its removal.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2.1, 2.2, 2.3, 3.4_

- [x] 4. Check links and identifiers (`design.md` Component 3, steps 3 and 4)
  - [x] 4.1 Open each link to `63Klabs/atlantis-mcp` at the Evidence commit and confirm it resolves. If one does not, replace it with a short summary of the evidence and record the replacement.
  - [x] 4.2 Open each upstream permalink and the two AWS documentation links, and confirm each resolves and its line anchor shows the cited code.
  - [x] 4.3 Run the Identifier scan on both Report files. Remove every match except the starter-01 commit SHA, and record each accepted match.
  - _Requirements: 3.3, 3.5, 4.1, 4.2, 4.3_

- [x] 5. Owner review (`design.md` Component 4, step 1)
  - [x] 5.1 Show the owner `REPORT-starter-02.md` with its title and repository from Component 1. Wait for an explicit go-ahead. Apply any requested change, re-run the Identifier scan, and ask again.
  - [x] 5.2 Do the same for `REPORT-template-network.md`. A go-ahead for one issue does not count for the other. If the owner declines an issue, record that and skip its filing.
  - _Requirements: 4.1, 5.1, 5.2_

- [x] 6. File the starter issue (`design.md` Component 4, steps 2, 3, and 5)
  - [x] 6.1 Search `63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs` for duplicates with the key terms from Component 4. Stop and show the owner any likely duplicate.
  - [x] 6.2 Re-run the Identifier scan on `REPORT-starter-02.md`, then run `gh issue create -R 63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs --title '<title>' --body-file .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-starter-02.md`, with no labels and no assignee.
  - [x] 6.3 If the Guard blocks the call or `gh` is not authenticated, print the full command for the owner and wait for the URL. Do not try another way.
  - [x] 6.4 Record the title, repository, URL, and UTC date under `Filed issues`.
  - _Requirements: 4.1, 5.3, 5.4, 5.5, 5.6, 6.1_

- [x] 7. File the network issue (`design.md` Component 4, steps 2 to 5)
  - [x] 7.1 Replace `<starter issue URL>` in `REPORT-template-network.md` with the URL from task 6.4. If the starter issue was not filed, remove the "related starter issue" clause instead.
  - [x] 7.2 Search `63Klabs/atlantis-cfn-template-repo-for-serverless-deployments` for duplicates with the key terms from Component 4. Stop and show the owner any likely duplicate.
  - [x] 7.3 Re-run the Identifier scan, then run `gh issue create -R 63Klabs/atlantis-cfn-template-repo-for-serverless-deployments --title '<title>' --body-file .kiro/specs/0-0-8-upstream-alias-integration-report/REPORT-template-network.md`, with no labels and no assignee. Apply task 6.3 if the call is blocked.
  - [x] 7.4 Record the issue under `Filed issues`.
  - _Requirements: 2.3, 4.1, 5.3, 5.4, 5.5, 5.6, 6.1_

- [x] 8. Record the issues in this repository (`design.md` Component 5)
  - [x] 8.1 Make the three `TODO.md` edits from Component 5 with the filed URLs. Skip the parts for an issue that was not filed.
  - [x] 8.2 Append the sentence from Component 5 to the note in `.kiro/steering/openapi-spec-sync.md`. Change no rule.
  - [x] 8.3 Run `git diff -- TODO.md .kiro/steering/openapi-spec-sync.md` and confirm the only new changes are the ones from tasks 8.1 and 8.2, and that the owner's earlier `TODO.md` edits are intact.
  - [x] 8.4 Fill in `Local record edits` in `RECORD.md`.
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.2_

- [x] 9. Final check
  - [x] 9.1 Repeat the version lookup from `changelog-convention-application.md` and confirm `## v0.0.8 (unreleased)` is still the only `(unreleased)` heading. Add no changelog entry: filing a report changes no behaviour (PLAN.md section 6).
  - [x] 9.2 Run `git status --short` and `git diff --stat`. Compared with task 1.1, expect new tracked changes only in `TODO.md` and `.kiro/steering/openapi-spec-sync.md`, and new untracked files only in the spec directory. Confirm `ISSUE.md`, `CHANGELOG.md`, and every file under `application-infrastructure/` are unchanged.
  - [x] 9.3 Confirm no Temporary clone remains.
  - [x] 9.4 Tell the owner the issue URLs, that the changes are uncommitted, and that the Deviation notes stay until upstream responds (tracked by the new 0-0-9 line in `TODO.md`).
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
