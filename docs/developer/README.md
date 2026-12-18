# Documentation for Developers

> Documentation for individuals with engineering, development, and/or technical knowledge who adds features, fixes bugs, maintains packages, and monitors the application or service performance.

Core Documents:

- [AGENTS document](../../AGENTS.md)
- [ARCHITECTURE document](../../ARCHITECTURE.md)
- [CHANGELOG document](../../CHANGELOG.md)
- [SECURITY document](../../SECURITY.md)
- [CONTRIBUTING](../../CONTRIBUTING.md)

Guides:

- [Testing guide](testing.md) - Where each package's tests run, what gates the build, and how to write tests
- [Code style and lint](code-style.md) - 2-space indentation, running lint in a package, the Build-stage lint gate, and skipping the reindent commit in `git blame`
- [Documentation semantic search](documentation-semantic-search.md) - Bedrock-assisted retrieval layer internals and how to extend it
- [Agent asset tools](agent-asset-tools.md) - Registry-driven steering/hooks/AGENTS.md tools and how to add a new asset type
- [Tool discovery enhancement](tool-discovery.md) - Tool Metadata Registry fan-out, the single `tool-catalog.js` merge, and the `search-common` normalization layer
- [MCP protocol sources of truth](mcp-protocol-sources.md) - Where supported revisions, server identity, and `instructions` are defined, and how to add or advertise a revision
- [Post-deploy verification](post-deploy-verification.md) - Running the Verifier by hand, setting up a stage verification key, and adding or changing a check
- [Gradual deployment](gradual-deployment.md) - What API traffic follows, the N and N+1 compatibility rule, cache key versioning, and the alias integration guard test
- [Release process](release-process.md) - Verify and prepare passes, the allow-list, publishing on GitHub, the release gate, and starting the next cycle
- [API reference page](api-reference-page.md) - How `/docs/api/` is generated, why the Redoc version is pinned, and how to change it
- [Static site CDN scripts](static-site-cdn-scripts.md) - Why the sign-in pages pin the Cognito SDK, what the guard test enforces, and how to change the version
- [Client address](client-address.md) - How the rate-limit address is resolved and normalized, why no code reads a forwarding header, and how to test it
- [Agent-run deploys](agent-run-deploys.md) - The `agent-deploy` kit: the files it adds, the `ad` command forms and operations, how a spec uses it, Transition mode, adding an Extension, the limits of each safeguard, and what to do for each `STOP`
