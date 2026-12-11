# `checkBucketAccess` always returns true, so the documented bucket tag is never checked

Spun off from [0-0-8-lint-indent-and-code-style PLAN.md](../0-0-8-lint-indent-and-code-style/PLAN.md) (Decision D10, and Section 6 "Spin-offs"). Code facts checked against `dev` at `f7a8e31` on 2026-12-10. Deployed facts checked read-only on the `test` stage with the `release` profile on the same day.

## Summary

The README, `ARCHITECTURE.md`, the `AtlantisS3Buckets` parameter description, and the admin docs all say a bucket must carry the tag `atlantis-mcp:Allow=true` before the Read function serves templates, starters, or agent assets from it. The function that is meant to enforce this, `checkBucketAccess`, is a stub that returns `true` for every bucket. Any bucket listed in `AtlantisS3Buckets` (or the code default) is read whether it has the tag or not. The code comments next to the callers say the tag is checked.

## How it works today

| Item | State |
|------|-------|
| Stub copies | Three, all returning `true`: `read-function/models/s3-templates.js:25`, `models/s3-starters.js:23`, `models/s3-common.js:37` |
| Callers | `s3-templates.js:416`, `:525`, `:711`; `s3-starters.js:249`, `:413`; `s3-agent-assets.js:236`, `:392` (through `S3Common`, with `// >!` comments that state the tag is checked) |
| Wrong call in the stub | `s3-templates.js` builds a `GetObjectTaggingCommand` with `Key: ''`, an object-tag call, and never sends it. A bucket check needs `GetBucketTaggingCommand` |
| IAM | `template.yml:2012-2022` (`S3ReadOnlyAccess`) already grants `s3:GetBucketTagging`, but on `arn:aws:s3:::*` and `arn:aws:s3:::*/*` with `# TODO: Scope` comments. The same statement grants `s3:GetObject`, `s3:GetObjectVersion`, `s3:ListBucket`, and `s3:ListBucketVersions` on every bucket |
| Bucket list | `ATLANTIS_S3_BUCKETS` from the `AtlantisS3Buckets` parameter (`template.yml:320`, default `""`). When empty, `config/settings.js:276` falls back to `['63klabs']` |

Tests that encode the stub's behavior:

- `tests/unit/models/s3-common.test.js:61-87`
- `tests/unit/models/s3-templates-dao.test.js:343-351`
- `tests/integration/s3-integration.test.js:36-65` (a `describe.skip` suite listed in [0-0-8-prune-tests-and-ensure-automation](../0-0-8-prune-tests-and-ensure-automation/ISSUE.md))
- `tests/unit/models/s3-agent-assets-brownout.property.test.js` (mocks it; comments at `:28-41`, `:83-84`, `:133-135`)

Documentation that promises the check: `README.md:120`, `ARCHITECTURE.md:745`, `docs/admin-ops/deployment/multiple-s3-buckets.md` (section "atlantis-mcp:Allow"), `docs/admin-ops/deployment/agent-asset-layout.md:98`.

## Deployed state (test, checked 2026-12-10)

- The test stack's `AtlantisS3Buckets` parameter is empty, so the Read function uses the code default `63klabs`.
- The `63klabs` bucket's only tag key is `isPublic`. It has no `atlantis-mcp:Allow` and no `atlantis-mcp:IndexPriority` tag.
- So a fail-closed tag check deployed as-is would stop `test` from serving any template, starter, or agent asset. Beta and prod were not checked.

```bash
# Read-only re-check (values from .env)
aws cloudformation describe-stacks --stack-name "$APPLICATION_STACK_NAME" \
  --profile "$PROFILE" --region "$REGION" \
  --query "Stacks[0].Parameters[?ParameterKey=='AtlantisS3Buckets'].ParameterValue" --output text
aws s3api get-bucket-tagging --bucket 63klabs --profile "$PROFILE" --query 'TagSet[].Key' --output text
```

## Impact

- **Access control.** The tag is the documented opt-in for which buckets the server reads. Today the only control is the bucket list itself. An operator who removes the tag to withdraw a bucket gets no effect.
- **Least privilege.** The Read function's S3 read permissions cover every bucket in the account and any bucket readable cross-account. Scoping them to the configured buckets limits what a bug or a misconfigured bucket list can reach.
- **Misleading code.** The `// >!` security comments at the callers state a check that does not happen, which affects reviews and audits.
- No exploit is known. The bucket list is set by the deployer, not by API callers.

## Expected behavior

The Read function serves content only from configured buckets that carry `atlantis-mcp:Allow=true`, and its IAM policy allows S3 reads only on those buckets. Or, if the tag is not wanted, the documentation and code comments stop claiming it.

## Possible fix

1. One implementation in `models/s3-common.js` using `GetBucketTaggingCommand`, with the two private copies in `s3-templates.js` and `s3-starters.js` replaced by calls to it.
2. Cache the result per bucket for the life of the container, or with a TTL, so each request does not add an S3 call.
3. Scope `S3ReadOnlyAccess` to the configured buckets (`!Sub` over `AtlantisS3Buckets`, plus the code default if it stays).
4. Tag the buckets each stage reads before the check ships, or ship it in a warn-only mode first.
5. Update the tests listed above, and add tests for a tagged bucket, an untagged bucket, a `NoSuchTagSet` error, and an `AccessDenied` error.

## Open points for planning

- Fail-open or fail-closed when `GetBucketTagging` fails (`AccessDenied`, throttling, `NoSuchTagSet`).
- Warn-only first release, or enforce immediately after tagging the buckets.
- Who tags `63klabs` and any other bucket each stage reads, and whether the code default `63klabs` stays.
- How to express a scoped IAM resource list from a `CommaDelimitedList` parameter that may be empty.
- Cache lifetime for the tag result, and whether it shares the existing `CacheTTLS3BucketList` setting.
- Whether `atlantis-mcp:IndexPriority` is also unchecked (the test bucket has neither tag, yet test serves content).

## Related documentation

- [0-0-8-lint-indent-and-code-style PLAN.md](../0-0-8-lint-indent-and-code-style/PLAN.md), Decision D10
- [Multiple S3 buckets](../../../docs/admin-ops/deployment/multiple-s3-buckets.md)
- [Agent asset layout](../../../docs/admin-ops/deployment/agent-asset-layout.md)

## Handoff from 0-0-8-prune-tests-and-ensure-automation: skipped tests for `atlantis-mcp:IndexPriority`

Added 2026-12-11 when the six skipped `read-function` suites were mapped and deleted (decision OD6 of [0-0-8-prune-tests-and-ensure-automation](../0-0-8-prune-tests-and-ensure-automation/requirements.md)). The suites were `describe.skip`, so none of these cases ran. Un-skipped, each failed or passed only because nothing was mocked.

**State today.** `getIndexedNamespaces` in `models/s3-templates.js` and `models/s3-starters.js` does not read the `atlantis-mcp:IndexPriority` tag. It lists the root prefixes of the bucket (`ListObjectsV2` with `Delimiter: '/'`) and returns them in S3 order, and a `TODO` marks the tag read. The behavior below does not exist in the code. The Open points above ask whether the tag is also unchecked.

Cases from `tests/integration/s3-integration.test.js`, `describe('15.6.2 Test namespace indexing (atlantis-mcp:IndexPriority tag)')`, each calling `getIndexedNamespaces('test-bucket')` with `GetBucketTaggingCommand` mocked to return the tag set shown:

| Case | Tag set | Expected result |
|------|---------|-----------------|
| should index namespaces listed in IndexPriority tag | `atlantis-mcp:Allow=true`, `atlantis-mcp:IndexPriority=atlantis,finance,devops` | `['atlantis', 'finance', 'devops']` |
| should return empty array when IndexPriority tag is missing | `atlantis-mcp:Allow=true` only | `[]` |
| should handle single namespace in IndexPriority | `atlantis-mcp:IndexPriority=atlantis` | `['atlantis']` |
| should respect namespace priority order | `atlantis-mcp:IndexPriority=priority1,priority2,priority3` | `priority1`, `priority2`, `priority3` in that order |

Case from `tests/integration/multi-source-integration.test.js`, `describe('15.2.5 Namespace Discovery Across Buckets')`: "should discover namespaces from IndexPriority tag in each bucket". With three buckets tagged `atlantis,finance`, `devops,security`, and `atlantis`, `S3Templates.list` is expected to list the template prefix of each tagged namespace in each bucket (for example `bucket-2` with the prefixes `devops/` and `security/`).

The five `atlantis-mcp:Allow` cases (`describe('15.6.1 …')`) are recorded in the Coverage map of the prune spec's `VERIFICATION.md`. The test of `S3Templates.list` that reads namespaces from the root prefixes, and that this change may replace, is `tests/unit/models/s3-templates-list-namespaces.test.js`.
