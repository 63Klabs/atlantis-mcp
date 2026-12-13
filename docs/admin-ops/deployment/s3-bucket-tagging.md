# S3 Bucket Tagging Guide

## Overview

The 63Klabs Atlantis MCP Server uses two S3 bucket tags. The `atlantis-mcp:Allow` tag is required and is enforced: the Read function serves a bucket only while the tag is set to `true`. The `atlantis-mcp:IndexPriority` tag is optional and only orders namespaces.

## Tags

### atlantis-mcp:Allow

**Purpose:** Controls whether the MCP server serves the bucket

**Required:** Yes, on every bucket in `AtlantisS3Buckets`  
**Type:** String  
**Allowed Values:** `true` (case and surrounding spaces are ignored)

**Behavior:**
- The Read function serves a configured bucket only while the bucket has the tag `atlantis-mcp:Allow` with the value `true`
- A bucket with no tags, without the tag, with another value (such as `false`), or whose tags cannot be read is skipped
- The check fails closed: any error while reading the tags skips the bucket
- A skipped bucket is logged (see [Reason codes and log lines](#reason-codes-and-log-lines))

**Use Cases:**
- Enable access to organizational template buckets
- Disable access to a bucket under maintenance (see [Timing](#timing) and [Known limits](#known-limits) for how long cached content is still served)
- Control which buckets are served in different environments

---

### atlantis-mcp:IndexPriority

**Purpose:** Orders the namespaces of a bucket

**Required:** No  
**Type:** String (comma-delimited list)  
**Format:** `namespace1,namespace2,namespace3`

**Behavior:**
- Namespaces listed in the tag that exist in the bucket are searched first, in the order of the tag (first = highest priority)
- All other namespaces in the bucket follow, in S3 order
- The tag filters nothing: a namespace that is not listed is still indexed
- A missing tag, an empty tag, or a failed tag read leaves the namespaces in S3 order
- Entries are trimmed. An entry that is empty, is not a valid namespace (lowercase letters, digits, and hyphens, up to 63 characters), or repeats an earlier entry is ignored
- When two namespaces in a bucket hold a template or starter with the same name, the one from the higher-priority namespace is returned

**Example Values:**
```text
atlantis,finance,devops
```

**Priority Ordering:**
- `atlantis` - Highest priority (searched first)
- `finance` - Medium priority
- `devops` - Lowest priority
- Any other namespace in the bucket - Searched after these three, in S3 order

---

## Namespace Structure

Namespaces are root-level directories in S3 buckets that organize templates and starters:

```text
s3://acme-atlantis-templates-us-east-1/
├── atlantis/
│   ├── templates/v2/
│   │   ├── storage/
│   │   ├── network/
│   │   └── pipeline/
│   └── app-starters/v2/
│       ├── atlantis-starter-01.zip
│       └── atlantis-starter-01.json
├── finance/
│   ├── templates/v2/
│   └── app-starters/v2/
└── devops/
    ├── templates/v2/
    └── app-starters/v2/
```

**Namespace Guidelines:**
- Use lowercase names
- Use hyphens for multi-word names
- Keep names short and descriptive
- Common namespaces: `atlantis`, `finance`, `devops`, `engineering`, `operations`

---

## Buckets in Another Account

A bucket in another AWS account must grant `s3:GetBucketTagging` on the bucket ARN (`arn:aws:s3:::<bucket>`, without `/*`) to the stage's Read role in its bucket policy, as well as the object read. Without the grant, the Reason code is `access-denied` and the bucket is skipped.

The statement uses the same principal that the bucket policy lets read objects:

```json
{
  "Sid": "AtlantisMcpReadBucketTags",
  "Effect": "Allow",
  "Principal": {
    "AWS": "arn:aws:iam::123456789012:role/acme-mcp-server-prod-ReadLambdaExecRole"
  },
  "Action": "s3:GetBucketTagging",
  "Resource": "arn:aws:s3:::shared-templates-bucket"
}
```

The default bucket `63klabs` is used when `AtlantisS3Buckets` is empty. Deployments in another account than `63klabs` need the bucket owner's `s3:GetBucketTagging` grant; until it is in place they receive no `63klabs` content.

---

## IAM Permissions

The Read role can list, read, and read the tags of only the buckets in `AtlantisS3Buckets`, or `63klabs` when the list is empty. `template.yml` builds these two statements from the parameter, so you do not write them yourself. For one bucket they are:

```yaml
- Sid: S3ReadOnlyBucketAccess
  Effect: Allow
  Action:
    - s3:ListBucket
    - s3:ListBucketVersions
    - s3:GetBucketTagging
  Resource:
    - arn:aws:s3:::acme-atlantis-templates-us-east-1
- Sid: S3ReadOnlyObjectAccess
  Effect: Allow
  Action:
    - s3:GetObject
    - s3:GetObjectVersion
  Resource:
    - arn:aws:s3:::acme-atlantis-templates-us-east-1/*
```

Bucket actions take bucket ARNs and object reads take `bucket/*` ARNs. Adding a bucket to `AtlantisS3Buckets` and deploying extends both statements; the bucket still needs its `atlantis-mcp:Allow=true` tag.

---

## Timing

The Read function keeps the tags it read for each configured bucket for 60 seconds on non-production stages and 300 seconds on production (per Lambda container). A tag change is read within that time. Content already in the Service cache then keeps being served until it expires (see [Known limit 2](#known-limit-2-removing-the-tag-does-not-stop-cached-content)).

---

## Setting Bucket Tags

> **Warning**: `put-bucket-tagging` replaces every tag on the bucket. Read the current tags first and include each of them in the new tag set. A bucket with attribute-based access control (ABAC) enabled must be tagged with `TagResource` instead; see [PutBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketTagging.html).

### Using AWS CLI

```bash
# Read the current tags (the call fails with NoSuchTagSet when the bucket has none)
aws s3api get-bucket-tagging --bucket my-templates-bucket

# Write the full tag set: every existing tag, the required Allow tag,
# and optionally IndexPriority (comma-separated namespaces, highest priority first)
aws s3api put-bucket-tagging --bucket my-templates-bucket --tagging \
  'TagSet=[{Key=cost-center,Value=platform},{Key=atlantis-mcp:Allow,Value=true},{Key=atlantis-mcp:IndexPriority,Value="atlantis,finance"}]'
```

### Using AWS Console

1. Navigate to **S3** in AWS Console
2. Select your bucket (e.g., `acme-atlantis-templates-us-east-1`)
3. Click **Properties** tab
4. Scroll to **Tags** section
5. Click **Edit**
6. Keep the existing tags and add:
   - Key: `atlantis-mcp:Allow`, Value: `true`
   - Optional: Key: `atlantis-mcp:IndexPriority`, Value: `atlantis,finance,devops`
7. Click **Save changes**

### Using CloudFormation

```yaml
Resources:
  TemplatesBucket:
    Type: AWS::S3::Bucket
    Properties:
      BucketName: !Sub ${Prefix}-atlantis-templates-${AWS::Region}
      Tags:
        - Key: atlantis-mcp:Allow
          Value: "true"
        # Optional: orders namespaces, filters nothing
        - Key: atlantis-mcp:IndexPriority
          Value: atlantis,finance,devops
```

---

## Verifying Bucket Tags

### Using AWS CLI

```bash
# Get all tags for a bucket
aws s3api get-bucket-tagging \
  --bucket acme-atlantis-templates-us-east-1

# Check specific tag
aws s3api get-bucket-tagging \
  --bucket acme-atlantis-templates-us-east-1 \
  --query 'TagSet[?Key==`atlantis-mcp:Allow`].Value' \
  --output text
```

Expected output of the first command:

```json
{
  "TagSet": [
    {
      "Key": "atlantis-mcp:Allow",
      "Value": "true"
    },
    {
      "Key": "atlantis-mcp:IndexPriority",
      "Value": "atlantis,finance,devops"
    }
  ]
}
```

---

## Multi-Bucket Configuration

When using multiple S3 buckets, set the `atlantis-mcp:Allow=true` tag on each bucket, keeping each bucket's existing tags (see the warning under [Setting Bucket Tags](#setting-bucket-tags)). Tag every bucket in `AtlantisS3Buckets` (see [Known limit 1](#known-limit-1-an-untagged-bucket-hides-the-tagged-buckets-items-in-lists)).

| Bucket | `atlantis-mcp:Allow` | `atlantis-mcp:IndexPriority` (optional) |
|--------|----------------------|------------------------------------------|
| `acme-atlantis-templates-us-east-1` | `true` | `atlantis` |
| `acme-finance-templates-us-east-1` | `true` | `finance` |
| `acme-devops-templates-us-east-1` | `true` | `devops` |

**Priority Ordering:**
- Bucket priority is determined by order in the `AtlantisS3Buckets` CloudFormation parameter
- Namespace priority within each bucket is determined by the optional `atlantis-mcp:IndexPriority` tag
- If a template exists in multiple buckets/namespaces, the first occurrence is used

---

## Common Scenarios

### Scenario 1: Single Bucket, Multiple Namespaces

**Use Case:** Organization with multiple teams sharing one bucket

**Tags:** `atlantis-mcp:Allow=true`, and optionally `atlantis-mcp:IndexPriority=atlantis,finance,devops,engineering` to search those namespaces first, in that order

**CloudFormation Parameter:**
```yaml
AtlantisS3Buckets: acme-templates-us-east-1
```

---

### Scenario 2: Multiple Buckets, Single Namespace Each

**Use Case:** Separate buckets per team

**Tags:** each bucket has `atlantis-mcp:Allow=true`. The `atlantis-mcp:IndexPriority` tag is not needed when a bucket holds one namespace.

**CloudFormation Parameter:**
```yaml
AtlantisS3Buckets: acme-atlantis-templates-us-east-1,acme-finance-templates-us-east-1
```

---

### Scenario 3: Temporarily Disable Bucket

**Use Case:** Bucket under maintenance or migration

**Configuration:** Set the tag `atlantis-mcp:Allow` to `false` (or remove it), keeping the other tags of the bucket.

**Behavior:** After the tags are read again (see [Timing](#timing)) the MCP server skips this bucket and logs a warning. Content that is already cached can keep being served, see [Known limit 2](#known-limit-2-removing-the-tag-does-not-stop-cached-content). To cut a bucket off at once, remove it from `AtlantisS3Buckets` and deploy.

---

## Known Limits

These limits come from the way the cache library handles a failed refresh. They are tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26). On the `test` and `beta` stages, with the only configured bucket untagged and no list cached, the `list_templates`, `list_starters`, and `list_agent_assets` calls each returned HTTP 200 with the JSON-RPC error `-32603`. The behavior with a cached list was tested with the templates list only.

### Known limit 1: an untagged bucket hides the tagged buckets' items in lists

While any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`:

- A stage with no cached list gets no result (`null`) from the service, and that failure is cached for 1 hour on production (the lifetime of the templates list). Tagging the bucket afterwards does not help until that entry expires.
- A stage with a cached list gets the previous result, extended by 1 hour on each failed refresh.

**Workaround:** Tag every configured bucket before the first request. To drop a bucket you do not want to tag, remove it from `AtlantisS3Buckets` and deploy: the bucket list is part of the cache key. Tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).

### Known limit 2: removing the tag does not stop cached content

Removing the tag stops new reads after 60 seconds on non-production stages and 300 seconds on production, but content already cached can keep being served for the cache lifetime, and longer while each failed refresh extends it by 1 hour. On production the lifetime is 1 hour for the template and agent asset lists, and 24 hours for template content, starters, and agent asset content. For the templates list, the previous result kept the templates of the bucket that lost its tag, with `partialData: false`.

**Workaround:** To cut off a bucket at once, remove it from `AtlantisS3Buckets` and deploy: the bucket list is part of the cache key, and the Read role then also has no access to the bucket. If the list becomes empty, the stage uses `63klabs`. Tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).

---

## Reason Codes and Log Lines

When a bucket is denied, the Read function logs the bucket name and one Reason code. It logs no tag key or value other than the Reason code.

| Reason code | Meaning |
|-------------|---------|
| `tag-missing` | The tags were read and there is no `atlantis-mcp:Allow` tag |
| `tag-not-true` | The `atlantis-mcp:Allow` tag exists and its value is not `true` |
| `no-tag-set` | S3 returned `NoSuchTagSet`: the bucket has no tags at all |
| `access-denied` | S3 returned `AccessDenied`: the Read role may not read the tags (for a bucket in another account, the bucket policy lacks the `s3:GetBucketTagging` grant) |
| `unknown-error` | Another error whose name could not be logged safely |
| An S3 error name, such as `NoSuchBucket` | Another S3 error; the error name is logged |

Log lines you can search for:

- `Bucket access tag check denied <bucket> (reason: <Reason code>)` is logged when the tags are read from S3, not on a cache hit of the 60 or 300 second tag cache. A tag read that fails also writes an error log entry with the operation `GetBucketTagging`.
- `Bucket <bucket> does not have atlantis-mcp:Allow=true tag, skipping` is logged on every skip, so once per request that reaches the bucket. The query *S3 Bucket Access Issues* in [`cloudwatch-insights-queries.json`](../cloudwatch-insights-queries.json) matches this line.

To list the denials with their Reason codes in CloudWatch Logs Insights:

```text
fields @timestamp, @message
| filter @message like /Bucket access tag check denied/
| sort @timestamp desc
```

The result for a denied bucket in a list also carries an entry in `errors` with `error: 'Bucket access not allowed'` and `source` set to the bucket name. See [Known limit 1](#known-limit-1-an-untagged-bucket-hides-the-tagged-buckets-items-in-lists) for why a caller may not see it.

---

## Troubleshooting

### MCP Server Not Finding Templates

**Symptom:** Templates exist in S3 but MCP server returns empty list

**Diagnosis:**
```bash
# Check if bucket has the required tag
aws s3api get-bucket-tagging --bucket your-bucket-name

# Check Lambda logs for denials
aws logs tail /aws/lambda/acme-mcp-server-test-ReadFunction --follow
```

**Common Causes:**
1. Missing `atlantis-mcp:Allow=true` tag
2. Lambda role lacks `s3:GetBucketTagging` on the bucket (a bucket in another account needs the grant in its bucket policy)
3. A list was cached while a bucket was untagged (see [Known limit 1](#known-limit-1-an-untagged-bucket-hides-the-tagged-buckets-items-in-lists))

**Solutions:** Add the missing tag, keeping the bucket's existing tags (see the warning under [Setting Bucket Tags](#setting-bucket-tags)):

```bash
aws s3api put-bucket-tagging --bucket your-bucket-name --tagging \
  'TagSet=[{Key=cost-center,Value=platform},{Key=atlantis-mcp:Allow,Value=true}]'
```

---

### Bucket Skipped with Warning

**Symptom:** CloudWatch logs show `Bucket your-bucket-name does not have atlantis-mcp:Allow=true tag, skipping`

**Solution:** Find the Reason code in the line `Bucket access tag check denied your-bucket-name (reason: ...)` and use the table under [Reason codes and log lines](#reason-codes-and-log-lines). For `tag-missing` and `tag-not-true`, check the tag value. The value must be `true` (case and surrounding spaces are ignored):

```bash
aws s3api get-bucket-tagging --bucket your-bucket-name
```

---

### Namespaces in an Unexpected Order

**Symptom:** A template or starter with the same name exists in two namespaces and the wrong one is returned

**Solution:** Set the optional `atlantis-mcp:IndexPriority` tag to the namespaces in the order you want, highest priority first. The tag orders namespaces and filters nothing, so a missing tag does not hide a namespace.

---

## Best Practices

### Tag Management

- ✅ Set tags during bucket creation
- ✅ Read the current tags before you write a new tag set
- ✅ Document namespace purposes
- ✅ Use consistent namespace names across buckets
- ✅ Review and audit tags quarterly
- ❌ Don't change namespace order frequently (affects which duplicate wins)

### Namespace Organization

- ✅ Use team or department names for namespaces
- ✅ Keep namespace names short and descriptive
- ✅ Document namespace ownership
- ✅ Use separate namespaces for different template versions

### Security

- ✅ Limit who can modify bucket tags
- ✅ Use CloudFormation to manage tags (infrastructure as code)
- ✅ Audit tag changes using CloudTrail
- ❌ Don't expose sensitive information in namespace names

---

## Automation

### Bulk Tag Assignment Script

This script writes tags only to buckets that have none, because `put-bucket-tagging` replaces every existing tag. It skips a bucket that already has tags or whose tags cannot be read.

```bash
#!/bin/bash
# bulk-tag-buckets.sh

# Array of buckets and their IndexPriority values
declare -A BUCKETS=(
  ["acme-atlantis-templates-us-east-1"]="atlantis"
  ["acme-finance-templates-us-east-1"]="finance"
  ["acme-devops-templates-us-east-1"]="devops"
)

for bucket in "${!BUCKETS[@]}"; do
  namespaces="${BUCKETS[$bucket]}"

  # Only a bucket without tags (NoSuchTagSet) is safe to write
  if out=$(aws s3api get-bucket-tagging --bucket "$bucket" 2>&1); then
    echo "Skipping $bucket: it already has tags. Merge them by hand."
    continue
  fi
  case "$out" in
    *NoSuchTagSet*) ;;
    *) echo "Skipping $bucket: could not read its tags."; continue ;;
  esac

  echo "Tagging $bucket with namespaces: $namespaces"
  aws s3api put-bucket-tagging \
    --bucket "$bucket" \
    --tagging "TagSet=[{Key=atlantis-mcp:Allow,Value=true},{Key=atlantis-mcp:IndexPriority,Value=\"$namespaces\"}]"
  echo "Done: $bucket"
done
```

Usage:

```bash
chmod +x bulk-tag-buckets.sh
./bulk-tag-buckets.sh
```

---

## Related Documentation

- [Multiple S3 Bucket Configuration](./multiple-s3-buckets.md)
- [Agent Asset S3 Layout](./agent-asset-layout.md)
- [CloudFormation Parameters Reference](./cloudformation-parameters.md)
- [Deployment Guide](./README.md)

## External Resources

- [AWS S3 Bucket Tagging](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-tagging.html)
- [AWS CLI S3 API Reference](https://docs.aws.amazon.com/cli/latest/reference/s3api/)
