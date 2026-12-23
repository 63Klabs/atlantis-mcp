# Integration Guides

Connect the 63Klabs Atlantis MCP Server to your preferred AI assistant. Each guide walks through setup, configuration, and verification.

## Available Integrations

- [Kiro](kiro.md) - Kiro IDE with MCP support
- [Amazon Q](amazon-q.md) - AWS AI coding companion
- [ChatGPT](chatgpt.md) - OpenAI ChatGPT with custom actions
- [Claude](claude.md) - Anthropic Claude Desktop via MCP
- [Cursor](cursor.md) - Cursor IDE with MCP support

## Prerequisites

Before setting up any integration, ensure:

1. The 63Klabs Atlantis MCP Server is deployed and accessible
2. You have the server URL (e.g., `https://mcp.atlantis.63klabs.net/mcp/v1`)
3. Your AI assistant supports MCP or custom API actions

## API Key Authentication

The 63Klabs Atlantis MCP Server works without authentication at the public tier. Registering for an account and adding your API key to your MCP configuration unlocks higher rate limits and additional capabilities.

| Tier | How to access |
|------|---------------|
| Public | No API key needed — connect and start using |
| Registered | [Register for free](https://mcp.atlantis.63klabs.net/register/) and add your API key |
| Paid / Private | Contact us or redeem a promotion code on your [profile page](https://mcp.atlantis.63klabs.net/profile/) |

See the [rate limits page](https://mcp.atlantis.63klabs.net/docs/rate-limits/) for the full breakdown of request limits per tier.

### Getting your API key

1. [Register an account](https://mcp.atlantis.63klabs.net/register/)
2. After registration you will receive a unique API key — copy it immediately (it is shown only once)
3. If you lose your key, visit your [profile page](https://mcp.atlantis.63klabs.net/profile/) and regenerate it
4. Add the key to your AI assistant's MCP configuration (see the individual integration guides below)

Each integration guide includes the specific configuration for adding your API key.

### API key lifetime

An API key is valid for 120 days from the day it is issued, at registration or when you regenerate it. Using the key, redeeming a promotion code, or a change to your tier does not extend it. Your account, tier, and sign-in remain after the key expires.

Every response to a request made with a valid key includes the `X-MCP-Key-Expires` header. Its value is the date and time the key expires, in ISO 8601 UTC format:

```text
X-MCP-Key-Expires: 2027-04-21T14:03:00.000Z
```

Your [profile page](https://mcp.atlantis.63klabs.net/profile/) shows the same date and a notice during the last 14 days and after the key has expired. Responses to requests without a key, or with an unknown or expired key, do not include the header.

To get a new key, sign in to your [profile page](https://mcp.atlantis.63klabs.net/profile/) and choose **Regenerate API Key**. The new key is valid for 120 days from that day. Regenerating revokes the old key, so update the key in your AI assistant's configuration. A request with an expired key returns HTTP 401 with the message "API key expired" (see [Troubleshooting](../troubleshooting/README.md#problem-http-401-api-key-expired)).

---

## Related Documentation

- [MCP Tools Reference](../tools/README.md) - Available tools and parameters
- [Common Use Cases](../use-cases/README.md) - Practical examples
- [Troubleshooting Guide](../troubleshooting/README.md) - Common issues and solutions

## Support

If you need help with a specific use case:

- Documentation: [Full Docs on GitHub](https://github.com/63klabs/atlantis-mcp)
- GitHub Issues: [Report Issue](https://github.com/63klabs/atlantis-mcp/issues)
