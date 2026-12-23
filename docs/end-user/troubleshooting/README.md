# Troubleshooting Guide

This guide helps you diagnose and resolve common issues when using the 63Klabs Atlantis MCP Server.

## Table of Contents

- [Connection Issues](#connection-issues)
- [Rate Limiting](#rate-limiting)
- [Tool Errors](#tool-errors)
- [Performance Issues](#performance-issues)
- [Authentication Problems](#authentication-problems)
  - ["User not found" returns HTTP 422](#problem-user-not-found-returns-http-422)
  - [HTTP 401 API key expired](#problem-http-401-api-key-expired)
  - [API key returns 401 after a long break](#problem-api-key-returns-401-after-a-long-break)
  - [Forgot your password](#problem-forgot-your-password)
  - [Change your password while signed in](#problem-want-to-change-your-password-while-signed-in)
  - [Promotion code not applied](#problem-promotion-code-not-applied)
  - [Your tier changed when a promotion ended](#problem-my-tier-changed-when-a-promotion-ended)
  - [Sign-in page says it could not load a required script](#problem-sign-in-page-says-it-could-not-load-a-required-script)
- [Data Quality Issues](#data-quality-issues)
- [Integration-Specific Issues](#integration-specific-issues)
  - [Kiro fails to connect with a JSON parse error](#problem-kiro-fails-to-connect-with-a-json-parse-error)

---

## Connection Issues

### Problem: Cannot Connect to MCP Server

**Symptoms:**
- AI assistant reports connection failed
- Timeout errors
- "Server not responding" messages

**Possible Causes:**

1. **Incorrect URL**
   - Check configuration for typos
   - Verify URL format: `https://mcp.atlantis.63klabs.net/mcp/v1`
   - Ensure no trailing slash

2. **Network Issues**
   - Check internet connectivity
   - Verify firewall allows HTTPS traffic
   - Test URL in browser: should return JSON response

3. **Server Downtime**
   - Check server status page
   - Try again in a few minutes
   - Contact support if persistent

**Solutions:**

```bash
# Test connection with curl
curl -X POST https://mcp.atlantis.63klabs.net/mcp/v1 \
  -H "Content-Type: application/json" \
  -d '{}'

# Expected: JSON response with categories
```

**For Claude Desktop:**
```json
{
  "mcpServers": {
    "atlantis": {
      "url": "https://mcp.atlantis.63klabs.net/mcp/v1",
      "timeout": 30000
    }
  }
}
```

**For Cursor/Kiro:**
- Verify settings.json syntax
- Reload window after configuration changes
- Check IDE logs for detailed errors

---

## Rate Limiting

### Problem: HTTP 429 - Too Many Requests

**Symptoms:**
- "Rate limit exceeded" error
- HTTP 429 status code
- Requests blocked for 1 hour

**Understanding Rate Limits:**

Rate limits vary by tier. See the [rate limits page](https://mcp.atlantis.63klabs.net/docs/rate-limits/) for the full breakdown of request limits per tier.

**Check Rate Limit Status:**

Response headers show current status:
```text
X-RateLimit-Limit: <your-tier-limit>
X-RateLimit-Remaining: <requests-remaining>
X-RateLimit-Reset: <unix-timestamp>
```

**Solutions:**

1. **Wait for Reset**
   - Check `X-RateLimit-Reset` header (Unix timestamp)
   - Convert to local time: `date -r 1706284800`
   - Wait until reset time

2. **Reduce Request Frequency**
   - Batch multiple questions together
   - Use caching when possible
   - Avoid repeated identical requests

3. **Self-Host for Higher Limits**
   - Deploy your own instance
   - Configure custom rate limits
   - [63Klabs Atlantis MCP on GitHub](https://github.com/63klabs/atlantis-mcp)

**Prevention:**

- Cache AI assistant responses
- Use filters to narrow results
- Avoid polling or automated scripts
- Batch operations when possible

---

## Tool Errors

### Problem: TEMPLATE_NOT_FOUND

**Symptoms:**
- "Template 'xyz' not found" error
- Empty results when expecting templates

**Possible Causes:**

1. **Incorrect Template Name**
   - Check spelling
   - Verify file extension (.yml or .yaml)
   - Use exact name from list_templates

2. **Wrong Category**
   - Template may be in different category
   - Try without category filter

3. **Template Not in Configured Buckets**
   - Template may be in different bucket
   - Check bucket configuration

**Solutions:**

```text
# List all templates to find correct name
Ask AI: "List all available templates"

# Search by category
Ask AI: "Show me all Pipeline templates"

# Check specific bucket
Ask AI: "List templates from bucket xyz"
```

**Error Response Example:**
```json
{
  "error": {
    "code": "TEMPLATE_NOT_FOUND",
    "message": "Template 'template-pipline.yml' not found",
    "details": {
      "availableTemplates": [
        "template-pipeline.yml",
        "template-storage.yml"
      ]
    }
  }
}
```

Note the typo: "pipline" vs "pipeline"

---

### Problem: INVALID_INPUT

**Symptoms:**
- "Invalid input" error
- JSON Schema validation failed
- Missing required parameters

**Common Causes:**

1. **Missing Required Parameters**
   ```text
   # Wrong - missing category
   Ask AI: "Get template-pipeline.yml"
   
   # Correct
   Ask AI: "Get template-pipeline.yml from Pipeline category"
   ```

2. **Invalid Parameter Types**
   ```text
   # Wrong - version should be string
   version: 2.0.18
   
   # Correct
   version: "v2.0.18"
   ```

3. **Invalid Parameter Values**
   ```text
   # Wrong - invalid category
   category: "Pipelines"
   
   # Correct
   category: "pipeline"
   ```

**Solutions:**

- Check [MCP Tools Reference](../tools/README.md) for parameter requirements
- Verify parameter types and formats
- Use list_categories to see valid category names
- Review error message for specific validation failures

---

### Problem: STARTER_NOT_FOUND

**Symptoms:**
- "Starter 'xyz' not found" error
- Empty results for get_starter_info

**Possible Causes:**

1. **Missing Sidecar Metadata**
   - Starter exists but has no .json metadata file
   - Starter is excluded from discovery

2. **Missing GitHub Custom Property**
   - Repository doesn't have `atlantis_repository-type` property
   - Property value is not "app-starter"

3. **Incorrect Starter Name**
   - Check spelling
   - Use exact repository name

**Solutions:**

```text
# List all starters to find correct name
Ask AI: "List all available starters"

# Check specific organization
Ask AI: "List starters from 63klabs"
```

**For Self-Hosted:**
- Verify sidecar metadata files exist in S3
- Check GitHub custom properties are set
- Review logs for warnings about skipped starters

---

### Problem: DOCUMENT_NOT_FOUND

**Symptoms:**
- "Document not found in storage" error from `get_document` or `get_document_chunk`
- Error response includes a `githubUrl` field (possibly `null`)

**Possible Causes:**

1. **Not indexed yet** — the file hasn't been picked up by a documentation index build.
2. **Stale `filePath`/`hash`** — the lookup key came from an older search result and the underlying entry has since been superseded or expired.

**Solutions:**

- If the error includes a `githubUrl`, fetch the file directly from GitHub — `get_document` never fetches from GitHub itself, so a storage miss is expected to be handled client-side.
- Re-run `search_documentation` to get a current `filePath`/`hash` and try `get_document` again.

---

## Performance Issues

### Problem: Slow Response Times

**Symptoms:**
- Requests take >10 seconds
- Timeout errors
- Inconsistent performance

**Possible Causes:**

1. **Large Result Sets**
   - Listing all templates across many buckets
   - Searching large documentation index
   - Getting full template content

2. **Network Latency**
   - Geographic distance from server
   - Network congestion
   - ISP issues

3. **Cache Miss**
   - First request for specific data
   - Cache expired
   - Subsequent requests will be faster

**Solutions:**

1. **Use Filters**
   ```text
   # Slow - lists everything
   Ask AI: "List all templates"
   
   # Faster - filtered results
   Ask AI: "List Pipeline templates"
   ```

2. **Increase Timeout**
   ```json
   {
     "mcpServers": {
       "atlantis": {
         "url": "https://mcp.atlantis.63klabs.net/mcp/v1",
         "timeout": 60000
       }
     }
   }
   ```

**Performance Tips:**

- Use specific queries instead of broad searches
- Filter results to reduce data transfer

---

## Authentication Problems

### Problem: Authentication Required

**Symptoms:**
- "Authentication required" error
- HTTP 401 Unauthorized
- Invalid credentials

**Solutions:**

If you see authentication errors:

1. **Verify URL**
   - Ensure using public endpoint
   - Check for typos

---

### Problem: "User not found" returns HTTP 422

**Symptoms:**
- The profile, API key regeneration, or promotion code redemption request fails with `{ "error": "User not found" }`
- The HTTP status is `422`, where earlier versions returned `404`

**Cause:**

You are signed in, but there is no user record for your account. This happens, for example, when an account was removed for inactivity (see [API key returns 401 after a long break](#problem-api-key-returns-401-after-a-long-break)). Since v0.0.7 the status is `422` instead of `404`. A `404` is rewritten to the site's landing page by the CDN, so clients received HTML instead of the JSON error. The message is unchanged.

**Solution:**

If your own code checks for `404` on `/mcp/auth/profile`, `/mcp/auth/key/regenerate`, or `/mcp/auth/voucher/redeem`, check for `422` instead. To restore the account, [register again](https://mcp.atlantis.63klabs.net/register/).

---

### Problem: HTTP 401 API key expired

**Symptoms:**
- A key that used to work returns HTTP 401 Unauthorized
- The JSON-RPC error has code `-32001` and the message "API key expired"
- Signing in at [/login/](https://mcp.atlantis.63klabs.net/login/) still works

**Cause:**

An API key is valid for 120 days from the day it is issued, whether or not you use it. Using the key does not extend it. Your account, tier, and sign-in are not affected when the key expires.

**Solution:**

1. Sign in at [/login/](https://mcp.atlantis.63klabs.net/login/) and open your [profile page](https://mcp.atlantis.63klabs.net/profile/). It shows the date your key expired.
2. Choose **Regenerate API Key** and copy the new key. It is shown only once.
3. Replace the old key in your AI assistant's configuration.

To avoid a surprise, check the `X-MCP-Key-Expires` header on responses to your requests, or the key dates on your profile page. See [API key lifetime](../integration/README.md#api-key-lifetime).

> **Note**: A key that is not recognized returns a 401 with the message "Invalid API key" instead. Check that the key was copied completely and that it hasn't been regenerated since. Regenerating a key revokes the old one.

---

### Problem: API key returns 401 after a long break

**Symptoms:**
- A key that used to work now returns HTTP 401 Unauthorized
- The message is "Invalid API key" and not "API key expired"
- You haven't used the key, signed in to your profile, regenerated a key, or redeemed a promotion code for more than 90 to 120 days
- Signing in at [/login/](https://mcp.atlantis.63klabs.net/login/) fails as well

**Cause:**

Your account is kept for 90 to 120 days after your last activity. These count as activity: a request with a valid API key, signing in to your profile, regenerating a key, and redeeming a promotion code. Failed sign-in attempts and requests with an expired or unknown key do not count. An account with no activity in that time is removed for inactivity, along with its sign-in. The key cannot be recovered, and resetting your password won't bring the account back.

A key on its own stops working 120 days after it is issued, however often you use it (see [HTTP 401 API key expired](#problem-http-401-api-key-expired)). That case keeps your account, so you can sign in and regenerate the key.

**Solution:**

[Register again](https://mcp.atlantis.63klabs.net/register/) with your email address, verify it, and copy the new API key from your [profile page](https://mcp.atlantis.63klabs.net/profile/). Then update the key in your AI assistant's configuration.

> **Note**: A key that returns "Invalid API key" with recent activity has a different cause. Check that the key was copied completely and that it hasn't been regenerated since. Regenerating a key revokes the old one.

---

### Problem: Forgot your password

If you can't sign in because you've forgotten your password, use the self-service reset flow:

1. Go to [/forgot-password/](https://mcp.atlantis.63klabs.net/forgot-password/) or click **Forgot your password?** on the login page.
2. Enter the email address for your account and submit.
3. Check your inbox for a reset code. If it doesn't arrive within a few minutes, check your spam or junk folder.
4. Enter the code and choose a new password that meets the policy requirements shown on the page.
5. Once the reset succeeds, sign in at [/login/](https://mcp.atlantis.63klabs.net/login/) with your new password.

> **Note**: If your account hasn't been verified yet, you'll be redirected to complete verification before you can reset your password.

> **Note**: Resetting your password does **not** change your API key. Your existing API key continues to work after the reset. To regenerate your API key, use the **Regenerate API Key** button on your [profile page](https://mcp.atlantis.63klabs.net/profile/) after signing in.

---

### Problem: Want to change your password while signed in

You can change your password from your profile page without going through the reset flow:

1. Sign in and go to your [profile page](https://mcp.atlantis.63klabs.net/profile/).
2. Scroll to the **Password** section at the bottom of the page.
3. Enter your current password, then enter and confirm your new password.
4. Submit the form. You'll stay signed in after the change.

> **Note**: Changing your password does **not** affect your API key.

---

### Problem: Promotion code not applied

**Symptoms:**
- You enter a promotion code on your [profile page](https://mcp.atlantis.63klabs.net/profile/) and see a message that starts with "Voucher not applied", for example "Voucher not applied: your account already has the paid tier."
- A similar message says your account already has the tier "with no end date"
- You see "Your account changed while the voucher was being applied. Please try again."

**Cause:**
A promotion code never lowers your tier and never shortens a promotion you already have. A code is not applied when:
- It grants a lower tier than the one you have.
- It grants the same tier you have and that tier has no end date. There is nothing to extend.

A code for the same tier as an active promotion extends the promotion to the later of the two end dates. A code for a higher tier replaces your current tier for the length of the code.

The "account changed" message means your account was updated at the same moment you redeemed the code, for example by another request from you. The code was not applied.

**Solution:**
- For "Voucher not applied", you don't need to do anything. Your tier is unchanged, and the code was not used up, so you can still use it later, for example after your current promotion ends.
- For "Your account changed", wait a moment and enter the code again.
- Other messages, such as "Invalid voucher code", "Voucher has expired", or "Voucher has been fully redeemed", mean the code itself can't be used. Check it for typos, or contact the person who gave it to you.

> **Note**: Your profile page shows the tier you currently hold. Check it to see whether the code changed anything.

---

### Problem: My tier changed when a promotion ended

**Symptoms:**
- Your profile page shows a lower tier than it did before
- Your rate limit is lower than it was
- You redeemed a promotion code and its end date has passed

**Cause:**
A promotion ends on its end date. Your tier does not change at the exact moment, but with your first request after the end date, you return to the tier you held before the promotion, if that tier still applies. If it doesn't, you return to the registered tier. For example, if you had a paid tier with no end date and then redeemed a promotion for a higher tier, you return to paid when the promotion ends. If the paid tier had its own end date and that date has also passed, you return to registered.

Your rate limits change with your tier. See the [rate limits page](https://mcp.atlantis.63klabs.net/docs/rate-limits/) for the limits of each tier.

**Solution:**
Your API key and account are not affected, and you don't need to change your configuration. To get a higher tier again, redeem a new promotion code on your [profile page](https://mcp.atlantis.63klabs.net/profile/). A new code starts a new promotion, and the end of that promotion is handled the same way.

> **Note**: Your profile page shows the tier you hold now. After a promotion ends, it may still list the old end date until you make your next request with your API key.

---

### Problem: Sign-in page says it could not load a required script

**Symptoms:**

- The log in, register, forgot password, or profile page shows "This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page."
- The page's buttons can't be pressed

**Cause:**

The page uses a sign-in script that your browser downloads from `cdn.jsdelivr.net`. A content blocker, a network filter, or a lost connection can stop the download. Your browser also refuses the script if the file it receives is not the exact file the page expects.

**Solution:**

1. Check your network connection.
2. Allow `cdn.jsdelivr.net` for this site in your content blocker or network filter.
3. Reload the page.

If the message stays, [report an issue](#reporting-an-issue).

---

## Data Quality Issues

### Problem: Partial Data Returned

**Symptoms:**
- `partialData: true` in response
- `errors` array contains failures
- Some buckets/orgs missing from results

**Understanding Brown-Out Support:**

The MCP server continues operation when some data sources fail:
- Returns available data from working sources
- Includes error information for failed sources
- Logs detailed errors for troubleshooting

**Example Response:**
```json
{
  "templates": [...],
  "partialData": true,
  "errors": [
    {
      "source": "bucket-xyz",
      "sourceType": "s3",
      "error": "Access denied",
      "timestamp": "2025-01-15T10:30:00Z"
    }
  ]
}
```

**Possible Causes:**

1. **S3 Bucket Access Issues**
   - Insufficient permissions
   - Bucket doesn't exist
   - A bucket without the `atlantis-mcp:Allow=true` tag is skipped, but you cannot count on seeing it as `partialData: true` with an `errors` entry (see [Problem: A Bucket's Content Is Missing or a List Does Not Change](#problem-a-buckets-content-is-missing-or-a-list-does-not-change))

2. **GitHub API Issues**
   - Rate limit exceeded
   - Repository private without access
   - Network timeout

3. **Temporary Failures**
   - Service temporarily unavailable
   - Network issues
   - Timeout

**Solutions:**

1. **Review Error Details**
   - Check `errors` array in response
   - Identify which sources failed
   - Determine if data is sufficient

2. **For Self-Hosted:**
   - Verify S3 bucket tags
   - Check IAM permissions
   - Review CloudWatch logs
   - Test bucket access manually

3. **Retry Request**
   - Temporary failures may resolve
   - Wait a few minutes and retry

4. **Contact Support**
   - Persistent failures
   - Provide error details
   - Include timestamp and request ID

---

### Problem: A Bucket's Content Is Missing or a List Does Not Change

**Symptoms:**
- Templates, starters, or agent assets from one S3 bucket are missing
- A list call fails with an error instead of returning a list
- A list still shows the content of a bucket whose owner removed access, or does not show a bucket that was tagged a moment ago

**Cause:**

The MCP server serves an S3 bucket only while the bucket owner has set the tag `atlantis-mcp:Allow=true` on it (and, for a bucket in another AWS account, has granted the server read access to the bucket's tags). A bucket without the tag, or whose tags cannot be read, is skipped, and its content is removed from the results. Results are cached, which causes two effects for callers:

1. **A list can fail or stay unchanged while a bucket is untagged.** While any configured bucket is untagged, a list that also covers tagged buckets is not returned as `partialData: true` with the tagged buckets' items. When no list was cached before, the call can fail with an error, and that failure is cached for up to 1 hour. When a list was cached, you receive the previous list, which is kept for another hour each time the refresh fails. Tagging the bucket afterwards does not change the result until the cached entry expires. On the `test` and `beta` stages, with the only configured bucket untagged and no list cached, the `list_templates`, `list_starters`, and `list_agent_assets` calls each returned HTTP 200 with the JSON-RPC error `-32603`. The behavior with a cached list was tested with the templates list only.
2. **Content stays after a tag is removed.** Removing the tag stops new reads within 5 minutes on a production server (1 minute on a non-production server), but content that is already cached can keep being served for the cache lifetime (up to 24 hours for template content) and longer while refreshes fail. For the templates list, the previous list kept the templates of the bucket that lost its tag.

The server's operator can see the reason in its logs. Both effects are tracked in [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).

**Solutions:**

1. **Contact the operator of the MCP server.** The operator tags every configured bucket, or removes a bucket from the server's `AtlantisS3Buckets` parameter and deploys. The bucket list is part of the cache key, so the server then builds a new list instead of using the old entry.
2. **Wait for the cached entry to expire.** The templates list entry lasts 1 hour on production. A previous list that keeps failing to refresh is extended by another hour each time, so waiting may not be enough.
3. **For a self-hosted server:** see [S3 Bucket Tagging](../../admin-ops/deployment/s3-bucket-tagging.md) for the tag, the Reason codes, and the log lines.

---

### Problem: Stale Data

**Symptoms:**
- Old template versions shown
- Missing recent updates
- Outdated documentation

**Understanding Caching:**

Data is cached for performance:
- Template metadata: 24 hours
- Starter metadata: 24 hours
- Documentation index: 24 hours
- Full template content: 24 hours

**Solutions:**

1. **Wait for Cache Expiration**
   - Check cache TTL for resource type
   - Data will refresh automatically

2. **For Self-Hosted:**
   - Clear cache manually
   - Adjust TTL values
   - Force cache refresh

3. **Verify Source Data**
   - Check S3 bucket for updates
   - Verify GitHub repository changes
   - Ensure changes are published

---

## Integration-Specific Issues

### Claude Desktop

**Problem: Configuration Not Loading**

1. Verify file location:
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`
   - Linux: `~/.config/Claude/claude_desktop_config.json`

2. Check JSON syntax:
   ```bash
   # Validate JSON
   cat claude_desktop_config.json | python -m json.tool
   ```

3. Restart Claude Desktop completely

**Problem: Tools Not Available**

- Verify server is enabled in config
- Check Claude Desktop version (requires recent version)
- Review Claude Desktop logs

---

### ChatGPT

**Problem: Custom GPT Not Working**

1. Verify OpenAPI specification is valid
2. Check action configuration
3. Test endpoint directly with curl
4. Review ChatGPT action logs

**Problem: Action Timeout**

- Increase timeout in action settings
- Use filters to reduce response size
- Check MCP server health

---

### Cursor

**Problem: @ Mention Not Working**

1. Verify server name in settings
2. Check settings.json syntax
3. Reload Cursor window
4. Verify Cursor version supports MCP

**Problem: Slow Suggestions**

- Check network latency
- Verify MCP server health

---

### Kiro

#### Problem: Kiro fails to connect with a JSON parse error

**Symptoms:**
- Kiro cannot connect and reports `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`

**Cause:**

Kiro sends a `GET` to the MCP endpoint. A server older than v0.0.7 answered that `GET` with the site's HTML landing page and HTTP status `200`. Kiro tried to read the HTML as JSON, and the first character, `<`, produced the error.

**Solution:**

A server at v0.0.7 or later answers a `GET` to `/mcp/v1` with HTTP status `405` and a JSON body. Check what your server returns:

```bash
# A v0.0.7 or later server returns HTTP 405, "Allow: POST", and a JSON body
curl -i -X GET https://mcp.atlantis.63klabs.net/mcp/v1
```

If you self-host and the response is HTML with status `200`, deploy v0.0.7 or later. See [HTTP methods](../supported-protocol-revisions.md#http-methods) for the full behavior.

**Problem: MCP Server Not Connected**

1. Check MCP Servers panel
2. Click "Reconnect"
3. Verify URL in settings
4. Review Kiro logs

**Problem: Auto-Approve Not Working**

- Check autoApprove list in config
- Verify tool names are correct
- Reload Kiro

---

### Amazon Q

**Problem: Extension Not Loading**

1. Check VS Code/IDE version
2. Verify Amazon Q extension enabled
3. Restart IDE
4. Check extension logs

**Problem: Authentication Failed**

- Re-authenticate with AWS Builder ID
- Check IAM permissions
- Verify AWS credentials

---

## Reporting an Issue

### Before Submitting an Issue

1. **Check This Guide**
   - Review relevant sections
   - Try suggested solutions

2. **Check Documentation**
   - [MCP Tools Reference](../tools/README.md)
   - [Integration Guides](../integration/)
   - [Common Use Cases](../use-cases/README.md)

3. **Gather Information**
   - Error messages (full text)
   - Request ID (from error response)
   - Timestamp of issue
   - Steps to reproduce
   - Configuration (sanitized)

### Submit an Issue

**Include:**
- Description of issue
- Error messages
- Request ID
- Timestamp
- Steps to reproduce
- Configuration (remove sensitive data)

**GitHub Issues:** [atlantis-mcp-server/issues](https://github.com/63klabs/atlantis-mcp/issues)

---

## Diagnostic Commands

### Test MCP Server Health

```bash
# Test server is responding
curl -i -X POST https://mcp.atlantis.63klabs.net/mcp/v1
```

### Check Rate Limit Status

```bash
# Make request and check headers
curl -i -X POST https://mcp.atlantis.63klabs.net/mcp/v1

# Look for headers:
# X-RateLimit-Limit: <your-tier-limit>
# X-RateLimit-Remaining: <requests-remaining>
# X-RateLimit-Reset: <unix-timestamp>
```

---

## Common Error Codes

| Code | Meaning | Solution |
|------|---------|----------|
| 400 | Bad Request | Check input parameters |
| 401 | Unauthorized | Check URL or credentials |
| 404 | Not Found | Verify resource name and category (or, for `get_document`, use the returned `githubUrl` to fetch directly) |
| 405 | Method Not Allowed | `/mcp/v1` accepts `POST` only (see [HTTP methods](../supported-protocol-revisions.md#http-methods)) |
| 422 | Unprocessable | `User not found` on the profile, key regeneration, and voucher redemption requests (see [above](#problem-user-not-found-returns-http-422)) |
| 429 | Rate Limit Exceeded | Wait for reset or self-host |
| 500 | Internal Server Error | Retry or contact support |
| 503 | Service Unavailable | Temporary issue, retry later |

---

## Frequently Asked Questions

**Q: Why am I getting rate limited?**

A: You've exceeded the request limit for your current tier. Check the [rate limits page](https://mcp.atlantis.63klabs.net/docs/rate-limits/) for details, or wait for your window to reset.

**Q: Can I increase rate limits?**

A: Yes. [Register for a free account](https://mcp.atlantis.63klabs.net/register/) to unlock higher limits, or contact us about paid and private tiers. You can also self-host with custom limits.

**Q: Why don't I see my template?**

A: Check bucket configuration, verify template name, namespace, and category.

**Q: How do I clear the cache?**

A: Cache expires automatically. For self-hosted, clear DynamoDB/S3 cache manually.

**Q: Why is data stale?**

A: Caching for performance. Wait for TTL expiration or adjust TTL in self-hosted instance.

**Q: Can I use this in production?**

A: Yes, but consider self-hosting for better performance and higher limits.

---

## Related Documentation

- [Integration Guides](../integration/README.md) - Set up your AI assistant
- [Common Use Cases](../use-cases/README.md) - Practical examples
- [MCP Tools Reference](../tools/README.md) - Available tools and parameters

## Support

If you need help with a specific use case:

- Documentation: [Full Docs on GitHub](https://github.com/63klabs/atlantis-mcp)
- GitHub Issues: [Report Issue](https://github.com/63klabs/atlantis-mcp/issues)
