# Multiple S3 Bucket Configuration

## Overview

The 63Klabs Atlantis MCP Server supports multiple S3 buckets for templates and app starters, allowing organizations to use custom templates alongside 63klabs templates with priority ordering. This guide explains how to configure and manage multiple S3 buckets.

## Use Cases

Multiple S3 bucket support enables:

1. **Organization-specific templates**: Use custom templates alongside 63klabs templates
2. **Department isolation**: Separate templates by department (finance, devops, engineering)
3. **Environment separation**: Different buckets for test and production templates
4. **Multi-tenant deployments**: Support multiple organizations from a single MCP server
5. **Gradual migration**: Migrate from one bucket to another while maintaining access to both

## Architecture

```text
┌─────────────────────────────────────────────────────────────┐
│               63Klabs Atlantis MCP Server                   │
│                                                             │
│  AtlantisS3Buckets: "bucket1,bucket2,bucket3"               │
│                                                             │
│  Priority Order: 1 → 2 → 3                                  │
└──────────────────┬──────────────────────────────────────────┘
                   │
        ┌──────────┼──────────┐
        │          │          │
        ▼          ▼          ▼
┌──────────┐ ┌──────────┐ ┌──────────┐
│ Bucket 1 │ │ Bucket 2 │ │ Bucket 3 │
│ Priority │ │ Priority │ │ Priority │
│    1     │ │    2     │ │    3     │
└──────────┘ └──────────┘ └──────────┘
│          │ │          │ │          │
│ atlantis │ │ finance  │ │ devops   │
│ finance  │ │ devops   │ │ custom   │
└──────────┘ └──────────┘ └──────────┘
```

## Configuration

### CloudFormation Parameter

Configure multiple S3 buckets using the `AtlantisS3Buckets` parameter:

```yaml
Parameters:
  AtlantisS3Buckets:
    Type: CommaDelimitedList
    Default: "acme-atlantis-templates-us-east-1,acme-finance-templates-us-east-1,acme-devops-templates-us-east-1"
    Description: Comma-delimited list of S3 buckets containing templates and starters
```

### Priority Ordering

The order of buckets in the comma-delimited list determines search priority:

```text
Bucket 1 (highest priority) → Bucket 2 → Bucket 3 (lowest priority)
```

When searching for templates or starters:
1. MCP server searches Bucket 1 first
2. If not found, searches Bucket 2
3. If not found, searches Bucket 3
4. If found in multiple buckets, uses the version from the highest priority bucket

## Bucket Requirements

### Tags

#### 1. atlantis-mcp:Allow (required, enforced)

The Read function serves a configured bucket only while the bucket has the tag `atlantis-mcp:Allow` with the value `true` (case and surrounding spaces are ignored). A bucket with no tags, without the tag, with another value, or whose tags cannot be read is skipped. The check fails closed: any error while reading the tags skips the bucket.

**Without this tag, the bucket will be skipped.**

A bucket in another AWS account must also grant `s3:GetBucketTagging` on the bucket ARN to the stage's Read role in its bucket policy (see [Cross-Account Access](#cross-account-access)).

#### 2. atlantis-mcp:IndexPriority (optional)

Orders the namespaces of the bucket. The tag filters nothing:

- Namespaces listed in the tag that exist in the bucket are searched first, in the order of the tag
- All other namespaces follow, in S3 order
- A missing tag leaves the namespaces in S3 order

**Format**: Comma-delimited list of namespace names (no spaces), highest priority first

**Priority**: Order in the list determines namespace priority within the bucket

#### Setting the tags

> **Warning**: `put-bucket-tagging` replaces every tag on the bucket. Read the current tags first and include each of them in the new tag set. A bucket with attribute-based access control (ABAC) enabled must be tagged with `TagResource` instead; see [PutBucketTagging](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketTagging.html).

```bash
# Read the current tags (the call fails with NoSuchTagSet when the bucket has none)
aws s3api get-bucket-tagging --bucket my-templates-bucket

# Write the full tag set: every existing tag, the required Allow tag,
# and optionally IndexPriority (comma-separated namespaces, highest priority first)
aws s3api put-bucket-tagging --bucket my-templates-bucket --tagging \
  'TagSet=[{Key=cost-center,Value=platform},{Key=atlantis-mcp:Allow,Value=true},{Key=atlantis-mcp:IndexPriority,Value="atlantis,finance"}]'
```

See [S3 Bucket Tagging](./s3-bucket-tagging.md) for the Reason codes, timing, and the log lines to search for.

#### Tag every configured bucket

Tag every bucket in `AtlantisS3Buckets`. While any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`. See [Known limits](#known-limits).

### Bucket Structure

Each bucket must follow the Atlantis directory structure:

```text
s3://bucket-name/
├── atlantis/                          # Namespace
│   ├── templates/v2/
│   │   ├── storage/
│   │   │   └── template-storage-s3.yml
│   │   ├── network/
│   │   └── pipeline/
│   └── app-starters/v2/
│       ├── atlantis-starter-express.zip
│       └── atlantis-starter-express.json
├── finance/                           # Namespace
│   ├── templates/v2/
│   └── app-starters/v2/
└── devops/                            # Namespace
    ├── templates/v2/
    └── app-starters/v2/
```

## Configuration Examples

### Example 1: Organization + 63klabs Templates

Use organization-specific templates with 63klabs templates as fallback:

```yaml
AtlantisS3Buckets: "acme-templates-us-east-1,63klabs-atlantis-templates-us-east-1"
```

**Tags** (add them with the command under [Setting the tags](#setting-the-tags), keeping each bucket's existing tags):

| Bucket | `atlantis-mcp:Allow` | `atlantis-mcp:IndexPriority` (optional) |
|--------|----------------------|------------------------------------------|
| `acme-templates-us-east-1` | `true` | `acme,finance,devops` |
| `63klabs-atlantis-templates-us-east-1` | `true` | `atlantis` |

**Result**: Organization templates take priority, 63klabs templates used as fallback

### Example 2: Department-Specific Buckets

Separate buckets for different departments:

```yaml
AtlantisS3Buckets: "acme-finance-templates-us-east-1,acme-devops-templates-us-east-1,acme-engineering-templates-us-east-1"
```

**Tags** (add them with the command under [Setting the tags](#setting-the-tags), keeping each bucket's existing tags):

| Bucket | `atlantis-mcp:Allow` | `atlantis-mcp:IndexPriority` (optional) |
|--------|----------------------|------------------------------------------|
| `acme-finance-templates-us-east-1` | `true` | `finance,shared` |
| `acme-devops-templates-us-east-1` | `true` | `devops,shared` |
| `acme-engineering-templates-us-east-1` | `true` | `engineering,shared` |

### Example 3: Test and Production Separation

Different buckets for test and production environments:

```yaml
# Test environment
AtlantisS3Buckets: "acme-templates-test-us-east-1,63klabs-atlantis-templates-us-east-1"

# Production environment
AtlantisS3Buckets: "acme-templates-prod-us-east-1,63klabs-atlantis-templates-us-east-1"
```

### Example 4: Multi-Region Buckets

Use buckets from multiple regions (requires cross-region access):

```yaml
AtlantisS3Buckets: "acme-templates-us-east-1,acme-templates-eu-west-1,acme-templates-ap-southeast-1"
```

**Note**: S3 bucket ARNs carry no region, so the Read role's permissions (built from `AtlantisS3Buckets`) cover buckets in any region. Each bucket still needs its `atlantis-mcp:Allow=true` tag.

## Namespace Priority

### Per-Bucket Namespace Priority

The optional `atlantis-mcp:IndexPriority` tag orders namespaces WITHIN each bucket. Listed namespaces that exist in the bucket come first, in tag order. All other namespaces follow, in S3 order. The tag filters nothing.

```text
Bucket 1: atlantis-mcp:IndexPriority = "finance,devops,atlantis"
  Priority: finance (1) → devops (2) → atlantis (3) → any other namespace

Bucket 2: atlantis-mcp:IndexPriority = "atlantis,finance"
  Priority: atlantis (1) → finance (2) → any other namespace
```

When two namespaces in a bucket hold a template or starter with the same name, the one from the higher-priority namespace is returned.

### Cross-Bucket Priority

When the same namespace exists in multiple buckets, bucket priority takes precedence:

```text
Bucket 1 (priority 1): namespaces = "finance,devops"
Bucket 2 (priority 2): namespaces = "finance,atlantis"

Search order for "finance" namespace:
  1. Bucket 1 / finance (highest priority)
  2. Bucket 2 / finance (lower priority)
```

### Combined Priority Example

```yaml
AtlantisS3Buckets: "bucket-a,bucket-b,bucket-c"
```

**Bucket A** (priority 1):
- IndexPriority: "acme,finance" (acme=1, finance=2)

**Bucket B** (priority 2):
- IndexPriority: "finance,devops" (finance=1, devops=2)

**Bucket C** (priority 3):
- IndexPriority: "atlantis" (atlantis=1)

**Effective search order** (each bucket's other namespaces, if any, follow its listed ones):
1. Bucket A / acme
2. Bucket A / finance
3. Bucket B / finance
4. Bucket B / devops
5. Bucket C / atlantis

## Template Deduplication

When the same template exists in multiple buckets, the MCP server uses the version from the highest priority bucket:

```text
Bucket 1: templates/v2/storage/template-storage-s3.yml (v2.0.5)
Bucket 2: templates/v2/storage/template-storage-s3.yml (v2.0.3)

Result: Uses v2.0.5 from Bucket 1 (higher priority)
```

**Deduplication rules**:
- Templates are identified by category, subcategory (if any), and template name. The namespace is not part of the identity
- First occurrence wins: buckets are searched in the order of `AtlantisS3Buckets`, and the namespaces of a bucket in the order set by `atlantis-mcp:IndexPriority`
- Lower priority versions are ignored
- Metadata includes source bucket information

## IAM Permissions

### Lambda Execution Role

The Read role can list, read, and read the tags of only the buckets in `AtlantisS3Buckets`, or `63klabs` when the list is empty. `template.yml` builds the two S3 statements from the parameter, so you do not write them. For the buckets `acme-templates-us-east-1` and `acme-finance-templates-us-east-1` they are:

```yaml
- Sid: S3ReadOnlyBucketAccess
  Effect: Allow
  Action:
    - s3:ListBucket
    - s3:ListBucketVersions
    - s3:GetBucketTagging
  Resource:
    - arn:aws:s3:::acme-templates-us-east-1
    - arn:aws:s3:::acme-finance-templates-us-east-1
- Sid: S3ReadOnlyObjectAccess
  Effect: Allow
  Action:
    - s3:GetObject
    - s3:GetObjectVersion
  Resource:
    - arn:aws:s3:::acme-templates-us-east-1/*
    - arn:aws:s3:::acme-finance-templates-us-east-1/*
```

Bucket actions take bucket ARNs and object reads take `bucket/*` ARNs. Each name in `AtlantisS3Buckets` must be a valid S3 bucket name, and the parameter rejects any other value at deploy time.

### Cross-Account Access

A bucket in another AWS account must allow the Read role in its bucket policy. The Read role's own policy (above) is not enough: the bucket policy must grant the object read and `s3:GetBucketTagging`. The tag read needs the bucket ARN without `/*`. Without the tag grant, the bucket is skipped with the Reason code `access-denied`.

**Bucket Policy** (in bucket account):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AtlantisMcpReadObjects",
      "Effect": "Allow",
      "Principal": {
        "AWS": "arn:aws:iam::123456789012:role/acme-mcp-server-prod-ReadLambdaExecRole"
      },
      "Action": [
        "s3:GetObject",
        "s3:GetObjectVersion",
        "s3:ListBucket",
        "s3:ListBucketVersions"
      ],
      "Resource": [
        "arn:aws:s3:::shared-templates-bucket",
        "arn:aws:s3:::shared-templates-bucket/*"
      ]
    },
    {
      "Sid": "AtlantisMcpReadBucketTags",
      "Effect": "Allow",
      "Principal": {
        "AWS": "arn:aws:iam::123456789012:role/acme-mcp-server-prod-ReadLambdaExecRole"
      },
      "Action": "s3:GetBucketTagging",
      "Resource": "arn:aws:s3:::shared-templates-bucket"
    }
  ]
}
```

The bucket also needs the `atlantis-mcp:Allow=true` tag, set by its owner.

The default bucket `63klabs` is used when `AtlantisS3Buckets` is empty. Deployments in another account than `63klabs` need the bucket owner's `s3:GetBucketTagging` grant; until it is in place they receive no `63klabs` content.

## Brown-Out Support

The MCP server implements brown-out support for partial data availability:

### Behavior

When one or more buckets fail:
- MCP server continues searching remaining buckets
- Logs detailed error information to CloudWatch
- Records an `errors` entry for the failed bucket and sets `partialData: true` in the data it builds

A bucket without the `atlantis-mcp:Allow=true` tag counts as a failed bucket. Brown-out does not apply to a list that includes an untagged bucket: see [Known limits](#known-limits).

### Example of the data built for a list

For a list in which the second bucket is untagged, the Read function builds this data. A caller does not receive it as it is, because the cache library treats a list with `errors` as a failed fetch (see [Known limits](#known-limits)):

```json
{
  "templates": [
    {
      "name": "template-storage-s3.yml",
      "namespace": "atlantis",
      "bucket": "acme-templates-us-east-1",
      "version": "v2.0.5"
    }
  ],
  "errors": [
    {
      "source": "acme-finance-templates-us-east-1",
      "sourceType": "s3",
      "error": "Bucket access not allowed",
      "timestamp": "2025-01-15T10:30:00.000Z"
    }
  ],
  "partialData": true
}
```

### Known limits

These limits come from the way the cache library handles a failed refresh. Both are tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26). On the `test` and `beta` stages, with the only configured bucket untagged and no list cached, the `list_templates`, `list_starters`, and `list_agent_assets` calls each returned HTTP 200 with the JSON-RPC error `-32603`. The behavior with a cached list was tested with the templates list only.

**Limit 1: an untagged bucket hides the tagged buckets' items in lists.** While any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`.
- A stage with no cached list gets no result (`null`) from the service, and that failure is cached for 1 hour on production. Tagging the bucket afterwards does not help until that entry expires.
- A stage with a cached list gets the previous result, extended by 1 hour on each failed refresh.

**Workaround:** Tag every configured bucket before the first request, or remove the bucket from `AtlantisS3Buckets` and deploy (see [Known limits](./s3-bucket-tagging.md#known-limits) in the tagging guide). Tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).

**Limit 2: removing the tag does not stop cached content.** Removing the tag stops new reads after 60 seconds on non-production stages and 300 seconds on production, but content already cached can keep being served for the cache lifetime (on production 1 hour for the template and agent asset lists, 24 hours for template content, starters, and agent asset content), and longer while each failed refresh extends it by 1 hour. For the templates list, the previous result kept the templates of the bucket that lost its tag, with `partialData: false`.

**Workaround:** To cut off a bucket at once, remove it from `AtlantisS3Buckets` and deploy: the bucket list is part of the cache key, and the Read role then also has no access to the bucket. If the list becomes empty, the stage uses `63klabs`. Tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).

### Monitoring

Monitor brown-out scenarios using CloudWatch Logs:

```bash
aws logs filter-log-events \
  --log-group-name /aws/lambda/acme-mcp-server-prod-ReadFunction \
  --filter-pattern "WARN" \
  --start-time $(date -u -d '1 hour ago' +%s)000
```

## Filtering by Bucket

### Service Layer Filtering

Services support optional `s3Buckets` filtering:

```javascript
// List templates from specific buckets only
const templates = await TemplatesService.list({
  s3Buckets: ['acme-templates-us-east-1', 'acme-finance-templates-us-east-1']
});
```

### MCP Tool Usage

Users can filter by bucket when calling MCP tools:

```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "list_templates",
    "arguments": {
      "s3Buckets": ["acme-templates-us-east-1"]
    }
  }
}
```

## Testing Multiple Buckets

### Verify Bucket Access

Test bucket access and tag configuration:

```bash
# Check bucket 1
aws s3api get-bucket-tagging --bucket acme-templates-us-east-1

# Check bucket 2
aws s3api get-bucket-tagging --bucket acme-finance-templates-us-east-1

# List objects in bucket 1
aws s3 ls s3://acme-templates-us-east-1/atlantis/templates/v2/ --recursive

# List objects in bucket 2
aws s3 ls s3://acme-finance-templates-us-east-1/finance/templates/v2/ --recursive
```

### Test Priority Ordering

Create test templates in multiple buckets:

```bash
# Upload to bucket 1 (higher priority)
aws s3 cp test-template-v2.yml s3://acme-templates-us-east-1/atlantis/templates/v2/storage/test-template.yml

# Upload to bucket 2 (lower priority)
aws s3 cp test-template-v1.yml s3://acme-finance-templates-us-east-1/atlantis/templates/v2/storage/test-template.yml

# Query MCP server - should return v2 from bucket 1
curl -X POST https://your-api-endpoint/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "get_template",
      "arguments": {
        "templateName": "test-template.yml",
        "category": "storage"
      }
    }
  }'
```

## Troubleshooting

### Issue: Bucket is skipped

**Symptoms**: Templates from a bucket are not returned

**Solutions**:
1. Verify the `atlantis-mcp:Allow=true` tag exists (the value must be `true`):
   ```bash
   aws s3api get-bucket-tagging --bucket your-bucket-name
   ```

2. Check CloudWatch Logs for the warning `Bucket your-bucket-name does not have atlantis-mcp:Allow=true tag, skipping` and the line `Bucket access tag check denied your-bucket-name (reason: ...)`:
   ```bash
   aws logs tail /aws/lambda/your-function-name --follow
   ```
   The Reason codes are listed in [S3 Bucket Tagging](./s3-bucket-tagging.md#reason-codes-and-log-lines).

3. Verify the bucket is in `AtlantisS3Buckets`. The Read role can read only those buckets.

4. If the bucket was untagged when a list was cached, the list can stay unchanged until its cache entry expires. See [Known limits](#known-limits).

### Issue: Wrong template version returned

**Symptoms**: Lower priority template is returned instead of higher priority

**Solutions**:
1. Verify bucket order in `AtlantisS3Buckets` parameter
2. Check the namespace order set by the optional `atlantis-mcp:IndexPriority` tag
3. Verify template exists in higher priority bucket

### Issue: Access Denied errors

**Symptoms**: Logs show the Reason code `access-denied`, or an S3 `AccessDenied` error for a bucket

**Solutions**:
1. Verify the bucket is in `AtlantisS3Buckets`. The Read role is scoped to those buckets
2. For cross-account buckets, verify the bucket policy grants the object read and `s3:GetBucketTagging` (on the bucket ARN, without `/*`) to the Read role
3. Check bucket encryption settings (KMS key permissions)

### Issue: Namespace not indexed

**Symptoms**: Templates in a namespace are not returned

**Solutions**:
1. Check the namespace directory exists in the S3 bucket and has the `templates/v2/` or `app-starters/v2/` prefix. The `atlantis-mcp:IndexPriority` tag does not hide a namespace: a namespace that is not listed is searched after the listed ones
2. Verify namespace name matches exactly (case-sensitive)
3. If a template or starter of the same name exists in a higher-priority namespace or bucket, that one is returned

## Best Practices

1. **Use descriptive bucket names**: Include organization, purpose, and region
2. **Document bucket purpose**: Add description tags to buckets
3. **Monitor bucket access**: Set up CloudWatch alarms for access errors
4. **Test priority ordering**: Verify templates are returned from correct buckets
5. **Use versioning**: Enable S3 versioning on all template buckets
6. **Implement lifecycle policies**: Archive old template versions
7. **Regular audits**: Review bucket configurations quarterly
8. **Document namespace structure**: Maintain documentation of namespace purposes

## Next Steps

- [Multiple GitHub Org Configuration](./multiple-github-orgs.md)
- [S3 Bucket Tagging](./s3-bucket-tagging.md)
- [Agent Asset S3 Layout](./agent-asset-layout.md)
- [Self-Hosting Guide](./self-hosting.md)

## Support

For issues or questions:
- GitHub Issues: [atlantis-mcp-server-phase-1/issues](https://github.com/63klabs/atlantis-mcp-phase-1/issues)
- Documentation: [README.md](../../README.md)
