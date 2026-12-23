# Architecture

The 63Klabs Atlantis MCP Server is a serverless application that exposes 63Klabs Atlantis DevOps Platform resources (CloudFormation templates, starter code, documentation) to AI assistants via the [Model Context Protocol](https://modelcontextprotocol.io/) (MCP). It is built entirely on AWS managed services and deployed through the Atlantis CI/CD pipeline.

## High-Level Architecture

```text
┌──────────────────┐
│   AI Assistant   │
│  (Claude, etc.)  │
└────────┬─────────┘
         │  JSON-RPC 2.0 over HTTPS
         ▼
┌──────────────────┐
│   API Gateway    │  ── OpenAPI 3.0 spec, CORS, request validation
│   (REST API)     │
└────┬─────────┬───┘
     │         │
     │ POST    │ POST /auth/key/regenerate
     │ /mcp/v1 │ POST /auth/voucher/redeem
     │         │ GET  /auth/profile
     ▼         ▼
┌──────────┐ ┌──────────┐       ┌──────────────────┐
│  Read    │ │  Auth    │──────►│  Cognito         │
│  Lambda  │ │  Lambda  │       │  User Pool       │
└──┬───────┘ └──┬───────┘       └──────────────────┘
   │            │
   │            ├──────────────►┌──────────────────┐
   │            │               │  DynamoDB        │
   ├────────────┼──────────────►│  (Users)         │
   │            │               └──────────────────┘
   │            │
   │            └──────────────►┌──────────────────┐
   │                            │  SSM Parameter   │
   ├───────────────────────────►│  Store           │
   │                            └──────────────────┘
   │
   ├───────────────────────────►┌──────────────────┐
   │                            │  DynamoDB        │
   │                            │  (Sessions)      │
   │                            └──────────────────┘
   │
   ├───────────────────────────►┌──────────────────┐
   │                            │  DynamoDB        │
   │                            │  (DocIndex)      │
   │                            └──────────────────┘
   │
   ├───────────────────────────►┌──────────────────┐
   │                            │  S3 Buckets      │
   │                            │  (Templates &    │
   │                            │   Starters)      │
   │                            └──────────────────┘
   │
   ├───────────────────────────►┌──────────────────┐
   │                            │  GitHub API      │
   │                            └──────────────────┘
   │
   └───────────────────────────►┌──────────────────┐
                                │  DynamoDB + S3   │
                                │  (Cache-Data)    │
                                └──────────────────┘


┌──────────────────┐       ┌──────────────────┐
│  EventBridge     │──────►│  Doc Indexer     │
│  (Cron Schedule) │       │  Lambda          │
└──────────────────┘       └───┬────┬─────────┘
                               │    │
                               │    └────────► ┌──────────────────┐
                               │               │  GitHub API      │
                               │               └──────────────────┘
                               │
                               └─────────────► ┌──────────────────┐
                                               │  DynamoDB        │
                                               │  (DocIndex)      │
                                               └──────────────────┘


┌──────────────────┐       ┌──────────────────┐
│  Cognito         │──────►│  Auth Lambda     │  Post-Confirmation trigger
│  (Post-Confirm)  │       │  (trigger mode)  │  generates API key + user record
└──────────────────┘       └──────────────────┘


┌──────────────────┐       ┌──────────────────┐       ┌──────────────────┐
│  CodeBuild       │──────►│  Post-Deploy     │──────►│  S3 Static       │
│  (Post-Deploy)   │       │  Scripts         │       │  Hosting Bucket  │
└──────────────────┘       └──────────────────┘       └──────────────────┘
```

## Core Components

### API Gateway

A single Regional REST API (`WebApi`, see [Regional endpoint and client identity](#regional-endpoint-and-client-identity)) with endpoints for MCP tool calls and authentication operations. The OpenAPI 3.0 specification (`template-openapi-spec.yml`) is embedded via `Fn::Transform` and defines request/response schemas, CORS configuration, and Lambda proxy integrations.

**Endpoints:**

| Method | Path | Lambda | Purpose |
|--------|------|--------|---------|
| POST | `/mcp/v1` | Read Lambda | MCP JSON-RPC 2.0 tool calls |
| POST | `/auth/key/regenerate` | Auth Lambda | Regenerate API key |
| POST | `/auth/voucher/redeem` | Auth Lambda | Redeem promotion voucher |
| GET | `/auth/profile` | Auth Lambda | Retrieve user profile |

### Read Lambda

The primary request handler. Receives all MCP tool calls through `POST /mcp/v1` and routes them internally based on the JSON-RPC `method` and tool name.

**Request lifecycle:**

```text
┌─────────────────────────────────────────────────────────────────────┐
│                        Read Lambda Handler                          │
│                                                                     │
│  1. Cold Start Init                                                 │
│     Config.init() → Config.promise() → Config.prime()               │
│                                                                     │
│  2. Parse Request                                                   │
│     ClientRequest(event, context) → Response(clientRequest)         │
│                                                                     │
│  3. Authenticate                                                    │
│     AuthResolver.resolveAuth(event, clientRequest.getClientIp())    │
│     ├─ No key → public tier (IP-based identity)                     │
│     ├─ Valid key → authenticated tier from Users table              │
│     └─ Invalid key → 401 Unauthorized                               │
│                                                                     │
│  4. Rate Limit                                                      │
│     RateLimiter.checkRateLimit(event, limits, authInfo)             │
│     ├─ Allowed → add rate-limit headers, continue                   │
│     └─ Exceeded → 429 Too Many Requests + Retry-After               │
│                                                                     │
│  5. Route & Process                                                 │
│     Routes.process(clientRequest, response)                         │
│     └─ JSON-RPC router → Controller → Service → Model               │
│                                                                     │
│  6. Finalize                                                        │
│     response.finalize() → API Gateway proxy response                │
└─────────────────────────────────────────────────────────────────────┘
```

**Internal structure (MVC-like):**

```text
src/lambda/read-function/
├── index.js              # Handler entry point
├── config/               # Settings, connections, tool descriptions, validations
├── routes/               # JSON-RPC method routing
├── controllers/          # Tool dispatch: templates, starters, documentation, validation, updates
├── services/             # Business logic: template resolution, doc search, naming validation
├── models/               # Data access: S3, GitHub API, DynamoDB DocIndex
├── utils/                # Cross-cutting: auth-resolver, rate-limiter, json-rpc-router,
│                         #   content-chunker, error-handler, mcp-protocol, naming-rules
└── views/                # Response formatting (mcp-response)
```

**MCP tools served:**

| Tool | Controller | Description |
|------|-----------|-------------|
| `list_templates` | templates | List CloudFormation templates by category |
| `get_template` | templates | Retrieve full template content (with chunking for large templates) |
| `list_template_versions` | templates | Version history for a template |
| `check_template_updates` | updates | Check for newer template versions |
| `list_categories` | templates | List available template categories |
| `list_starters` | starters | List application starter repositories |
| `get_starter_info` | starters | Detailed starter metadata |
| `search_documentation` | documentation | Search indexed documentation |
| `get_document` | documentation | Retrieve the full stored source file behind a search result (storage-only; never fetches from GitHub) |
| `get_document_chunk` | documentation | Retrieve one chunk of a large document (parity with `get_template_chunk`) |
| `validate_naming` | validation | Validate resource names against Atlantis conventions |
| `recommend` | documentation | Content recommendations for a documentation page |
| `list_agent_assets` | agent-assets | List Kiro agent assets (steering, hooks, AGENTS.md), optionally filtered by `assetType` |
| `get_agent_asset` | agent-assets | Retrieve one agent asset's full content by `assetType` and `name` |
| `list_agent_asset_types` | agent-assets | List the enabled agent-asset types with per-type asset counts |
| `get_agent_asset_chunk` | agent-assets | Retrieve one chunk of a large agent asset (parity with `get_template_chunk`) |

### Auth Lambda

Handles server-side authentication operations. Dual-purpose: responds to Cognito triggers and API Gateway proxy events.

**Event routing:**

```text
┌─────────────────────────────────────────────────────────────────────┐
│                        Auth Lambda Handler                          │
│                                                                     │
│  Event Detection:                                                   │
│  ├─ triggerSource present (any Cognito trigger)                     │
│  │   ├─ triggerSource === 'PostConfirmation_ConfirmSignUp'          │
│  │   │   └─ handlers/post-confirmation.js                           │
│  │   │       ├─ Check blocked/allowed email domains                 │
│  │   │       ├─ Check blocked/allowed countries                     │
│  │   │       ├─ Generate API key (atl_ + 32 hex chars)              │
│  │   │       ├─ HMAC-SHA256 hash with salt from SSM                 │
│  │   │       ├─ Store KEY#<hash> record in Users table              │
│  │   │       ├─ Update Cognito custom:tier and custom:api_key       │
│  │   │       └─ Return raw key (displayed once to user)             │
│  │   └─ any other triggerSource (e.g. PostConfirmation_ConfirmForgotPassword)
│  │       └─ return event unmodified (prevents InvalidLambdaResponseException)
│  │                                                                  │
│  ├─ httpMethod + path (API Gateway proxy)                           │
│  │   └─ routes/index.js → route dispatcher                          │
│  │       ├─ POST /auth/key/regenerate                               │
│  │       │   └─ handlers/key-regenerate.js                          │
│  │       │       ├─ Validate JWT from Authorization header          │
│  │       │       ├─ Delete old KEY# record                          │
│  │       │       ├─ Generate new API key + hash                     │
│  │       │       ├─ Store new KEY# record                           │
│  │       │       └─ Return new raw key                              │
│  │       │                                                          │
│  │       ├─ POST /auth/voucher/redeem                               │
│  │       │   └─ handlers/voucher-redeem.js                          │
│  │       │       ├─ Validate JWT                                    │
│  │       │       ├─ Look up VOUCHER#<code> record                   │
│  │       │       ├─ Validate expiry, max uses, target tier          │
│  │       │       ├─ Increment voucher currentUses                   │
│  │       │       ├─ Update user tier + tierExpiresAt                │
│  │       │       └─ Return updated tier info                        │
│  │       │                                                          │
│  │       └─ GET /auth/profile                                       │
│  │           └─ handlers/profile.js                                 │
│  │               ├─ Validate JWT                                    │
│  │               ├─ Query Users table by email (GSI)                │
│  │               ├─ Compute effective tier (check expiry)           │
│  │               ├─ Look up rate limit usage from Sessions table    │
│  │               └─ Return profile + usage + rate limit info        │
│  │                                                                  │
│  └─ Unrecognized → 400 error                                        │
└─────────────────────────────────────────────────────────────────────┘
```

**Internal structure:**

```text
src/lambda/auth-function/
├── index.js              # Handler entry point (event type detection + CORS)
├── handlers/
│   ├── post-confirmation.js   # Cognito trigger: key generation, domain checks
│   ├── key-regenerate.js      # API: regenerate API key
│   ├── voucher-redeem.js      # API: redeem promotion voucher
│   └── profile.js             # API: get user profile + usage stats
├── routes/
│   └── index.js               # Path-based route dispatcher
└── utils/
    ├── api-key.js             # Key generation (atl_ + 32 hex) and HMAC-SHA256 hashing
    ├── dynamo-client.js       # Users table CRUD + voucher lookups
    ├── jwt-validator.js       # Cognito JWT validation (JWKS fetch + signature verify)
    └── rate-limit-config.js   # Tier-based rate limit configuration
```

### Doc Indexer Lambda

A scheduled Lambda triggered by EventBridge (daily in production, weekly in test). Operates independently from the Read and Auth Lambdas.

**Pipeline:**

```text
EventBridge Schedule
        │
        ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     Doc Indexer Lambda                              │
│                                                                     │
│  index-builder.js (orchestrator)                                    │
│  ├─ github-client.js → Fetch repo archives from configured orgs     │
│  ├─ archive-processor.js → Extract files from tar.gz archives       │
│  ├─ file-filter.js → Select indexable files by extension/path       │
│  ├─ Extractors (per file type):                                     │
│  │   ├─ markdown.js → Headings, sections, content                   │
│  │   ├─ cloudformation.js → Parameters, resources, outputs          │
│  │   ├─ jsdoc.js → Function signatures, descriptions                │
│  │   └─ python.js → Docstrings, function definitions                │
│  ├─ hasher.js → Content hashing for change detection                │
│  └─ dynamo-writer.js → Batch write index entries to DocIndex table  │
└─────────────────────────────────────────────────────────────────────┘
```

## Agent Asset Tools (Registry-Driven)

A read-only family of MCP tools, served by the Read Lambda, that let AI assistants discover and retrieve example Kiro "agent assets" — steering documents, hooks, and `AGENTS.md` files today, with `skills` shipped disabled and future types addable later. Assets are sourced from the same S3 buckets and namespace layout already used for templates and starters (`{bucket}/{namespace}/utilities/v2/agent_assets/{folder}/{filename}`), adding no new AWS infrastructure or IAM.

Rather than one tool pair per asset type, the feature exposes a **fixed** set of generic tools — `list_agent_assets`, `get_agent_asset`, `list_agent_asset_types`, and `get_agent_asset_chunk` — that take the asset type as an `assetType` parameter, mirroring how `list_templates`/`get_template` take a `category` parameter. The full set of accepted `assetType` values is generated from a single registry, `config/agent-asset-types.js`'s `AGENT_ASSET_TYPES` array. Each entry declares `name` (the `assetType` enum value), `toolToken`, `folder` (the S3 subfolder), `extensions` (allowed file extensions), a `description`, and an optional `enabled` flag (`skills` ships with `enabled: false`). `validateRegistry()` runs once at module load and fails initialization fast — exposing no agent-asset tools — if any entry is missing a required field or duplicates another entry's `name`, `toolToken`, or `folder`.

```text
AGENT_ASSET_TYPES registry
  │
  ├─ generateToolDefinitions() / generateSchemas() / generateExtendedDescriptions() / getToolDispatch()
  │     merged into: config/settings.js, utils/schema-validator.js,
  │                  config/tool-descriptions.js, utils/json-rpc-router.js
  │
  ▼
controllers/agent-assets.js  (list / get / listTypes / getChunk — validates input, resolves assetType)
  ▼
services/agent-assets.js     (caching via CacheableDataAccess, strict assetType/bucket validation)
  ▼
models/s3-agent-assets.js    (S3 DAO: list/get, extension filtering, dedup, SHA-256)
  ▼
S3 buckets: {namespace}/utilities/v2/agent_assets/{folder}/{filename}
```

Adding a new asset type — or enabling the shipped-but-disabled `skills` type — requires **only a new entry in `AGENT_ASSET_TYPES`** (or removing/flipping its `enabled: false`). The new `name` automatically becomes an accepted `assetType` value for the existing `list_agent_assets`/`get_agent_asset` tools; no new tool is created, and the generic controller, service, and DAO logic (which all operate over whatever the registry currently contains) require no changes. See the [developer guide](docs/developer/agent-asset-tools.md) for the step-by-step procedure.

Large assets degrade gracefully like large templates: `get_agent_asset` responses over the configured size threshold return a `contentTruncated: true` summary with a `totalChunks` count, and `get_agent_asset_chunk` retrieves the content incrementally by zero-based `chunkIndex` — the same `ContentSizer`/`ContentChunker` pattern used by `get_template`/`get_template_chunk`.

## Tool Discovery Enhancement

A set of additive changes to the Read Lambda and the Doc Indexer that make the server the
first place an AI agent looks for Atlantis platform resources, and make `@63klabs/cache-data`
reachable by the queries an agent would naturally write despite its name not containing
"atlantis". See the [developer guide](docs/developer/tool-discovery.md) for implementation
detail and the [admin-ops guide](docs/admin-ops/documentation-indexer.md) for the
`atlantis_repository-type` operational prerequisite.

### `search-common` Lambda Layer

A new Lambda Layer, `layers/search-common/`, shared by the Read Lambda and the Doc Indexer,
holding the single normalization implementation (`normalize.js`: `normalizeTerm`,
`normalizeText`, a shared stop-word set, and an ordered suffix-reduction table) that both
index-time tokenization and query-time tokenization call. It follows the `doc-ai-common`
layer's precedent exactly — same `ContentUri`/`Layers` wiring, same `loadLayerModule`-style
indirection with an env-var override for tests — but is deliberately a separate layer rather
than an addition to `doc-ai-common`, since normalization is required by the always-on
keyword search path regardless of whether the optional Bedrock semantic-search feature
(`doc-ai-common`'s actual purpose) is enabled.

```text
layers/search-common/nodejs/normalize.js
  │
  ├── required by doc-indexer/lib/extractors/{markdown,cloudformation,jsdoc,python}.js
  │     (index-time tokenization — replaces four previously-independent copies)
  │
  └── required by read-function/models/doc-index.js
        (query-time tokenization — replaces a fifth, previously-divergent implementation)
```

Because both sides call one implementation, index-time and query-time token sets cannot
diverge, and because the token set for any term always includes the term as written, the
change is re-index tolerant: a query against an index built before the layer existed still
matches.

### `tier-common` Lambda Layer

A Lambda Layer, `layers/tier-common/`, shared by the Read Lambda and the Auth Lambda, holding
the shared tier rules: the one rule for reading a user's tier end date (`effective-tier.js`) and the
rate-limit window and Sessions key rule (`rate-window.js`). The end-date rule exists because the two
functions previously read `tierExpiresAt` by different rules (the Read Lambda compared an ISO 8601
string with epoch seconds, so a lapsed tier was never downgraded). It follows the `search-common`
precedent: same `ContentUri`/`Layers` wiring, and a `utils/tier-common.js` loader in each function
that requires both modules from `${TIER_COMMON_LAYER_PATH || '/opt/nodejs'}` and returns their exports as one object. There is deliberately no
local fallback copy, so a function deployed without the layer fails its cold start instead of
running a second copy of the rule. Both modules are pure: no AWS SDK, no I/O, no logging, and the
clock is read only through a `nowMs` argument.

| Export | Purpose |
|--------|---------|
| `parseTierExpiry(value, nowMs)` | The one parser. Returns `none` (null or absent), `active`, `lapsed`, or `malformed`, plus the instant in milliseconds |
| `computeEffectiveTier(storedTier, tierExpiresAt, nowMs, fallback)` | The tier a record is entitled to now, with `restoreTo` and `fallbackState` when it has lapsed |
| `resolveRecordTier(record, nowMs)` | `computeEffectiveTier` applied to a user record, including its remembered lower tier |
| `fallbackFromRecord(record)` | Reads `fallbackTier` and `fallbackExpiresAt` from a record, or `null` |
| `tierRank(tier)`, `TIER_RANK` | Tier order (`public` < `registered` < `paid` < `private`); `undefined` for an unknown name |
| `malformedExpiryLogFields(...)` | Size-bounded fields for the `TIER_EXPIRY_MALFORMED` log line |
| `EXPIRY_STATE` | The four state names |

`rate-window.js` exists so that the Read Lambda's rate limiter, which writes the Sessions record, and the Auth Lambda's profile, which reads it, cannot compute different keys (spec 0-0-8-rate-limit-record-shared-across-tiers).

| Export | Purpose |
|--------|---------|
| `resolveTierLimits(limits, tier)` | The Applied tier and its limits. An unknown, empty, or inherited name (`__proto__`, `toString`) resolves to `public` |
| `computeWindowBoundaries(windowInMinutes, nowMs)` | Window start and reset in minutes since the epoch, aligned to UTC multiples of the window. `hh:00:00.000` belongs to the earlier window |
| `computeSessionKey({ tier, identity, windowStartMinutes, salt })` | HMAC-SHA-256 keyed by the salt over `rl2\|tier\|windowStartMinutes\|identity`, 64 hex characters |
| `computeReportedCounts(remaining, limitPerWindow)` | The `Limit` and `Remaining` a client sees: `Remaining` is never above `Limit`, and a limit that is not a positive number is reported as `0` |

```text
layers/tier-common/nodejs/effective-tier.js
  │
  ├── read-function/utils/auth-resolver.js
  │     (request tier, TTL renewal, and the persisted Downgrade)
  │
  ├── auth-function/services/profile.js
  │     (the tier the profile page shows)
  │
  └── auth-function/services/voucher-redeem.js
        (decideRedemption: what the user holds now, before a voucher is applied)
```

```text
layers/tier-common/nodejs/rate-window.js
  │
  ├── read-function/utils/rate-limiter.js
  │     (Sessions key, window, and reported counts for every MCP request)
  │
  └── auth-function/services/profile.js
        (the same key and counts on the profile page)
```

- **Accepted forms.** `YYYY-MM-DD` (00:00:00 UTC), or `YYYY-MM-DDTHH:mm`, `:ss`, or `:ss.f` to `.fff`
  followed by `Z` or a numeric offset (`+HH:mm`, `-HH:mm`). A time form without an offset is read as UTC.
  `Date.parse` and `new Date(string)` are not used, so the grammar does not depend on the runtime,
  and input over 29 characters is rejected before the pattern runs.
- **Lapsed at or before now.** A value equal to the current instant is `lapsed`.
- **Malformed fails closed.** Anything else (a number, an impossible date such as `2026-02-30`, an
  array) is `malformed`, and the effective tier is `registered`. The Read Function and the profile
  log `TIER_EXPIRY_MALFORMED`; neither rewrites the stored tier or end date, so the record needs a
  manual fix.
- **Remembered lower tier (fallback).** When a record has lapsed, its `fallbackTier` and
  `fallbackExpiresAt` are judged by the same parser. The fallback applies only if its tier is a known
  tier above `registered` and below the tier that lapsed, and its own end date is `none` or `active`.
  Then that tier is the effective tier and `restoreTo` says what to write back. Otherwise the result
  is `registered`.

The layer adds no dependency, no IAM, and no standing cost, so it is attached unconditionally. It is
attached to the Read and Auth functions only. The Read Function now lists five layers (Lambda Insights,
the Parameters and Secrets extension, `doc-ai-common`, `search-common`, and `tier-common`), the Lambda
maximum, so the next shared module for that function must go into an existing repository layer. An
architecture test reads `template.yml` and asserts the layer wiring and the IAM statements described in
[User record lifecycle](#user-record-lifecycle).

### Tool Metadata Registry fan-out

`read-function/config/tool-metadata.js` declares per-tool discovery metadata — title,
behavioral annotations, category, trigger keywords, related tools, when-to-use/when-not-to-
use guidance, and structured examples — in one module keyed by tool name, mirroring the
`config/agent-asset-types.js` registry pattern used by the Agent Asset Tools above.
`validateRegistry()` runs at module load and fails Lambda cold start if a manifest tool has
no entry, an entry names a nonexistent tool, or a required field is missing.

```text
config/tool-metadata.js (TOOL_METADATA registry)
  │
  ├── generateAnnotations() / generateTitles() / getDiscoveryBlock()
  │
  ▼
utils/tool-catalog.js  (buildToolCatalog() — the SINGLE manifest/description/metadata merge)
  │
  ├── utils/json-rpc-router.js  (tools/list)
  └── controllers/tools.js      (list_tools)
```

Before this feature, `tools/list` and `list_tools` each independently merged the manifest
with extended descriptions. `buildToolCatalog()` is now the only place that merge happens;
both call sites call it and nothing else, so a tool's description or metadata can never
drift between the two surfaces. The registry's discovery fields are composed into the
served description *text* rather than emitted as separate wire fields, so they reach every
protocol revision without risking schema rejection on an older one; `title`/`annotations`
are included only on a revision the server has confirmed permits them.

### Corpus manifest

Every `search_documentation` response carries an additive `indexedRepositories` field
listing the repositories currently in the index — independent of what the query matched,
and present even on a zero-result response — so a query that finds nothing still tells the
agent what repositories exist to search instead. The field degrades through a `full` /
`compact` / `count` ladder against a configurable byte budget
(`MCP_CORPUS_MANIFEST_MAX_BYTES`), and is always degraded or omitted before the manifest can
cause a caller's requested search results to be truncated.

```text
models/corpus.js  (DAO: GetItem on corpus:{version}/manifest, version-keyed cache)
  │
  ├── 'indexer' source  — doc-indexer/lib/dynamo-writer.js writeCorpusManifest()
  │                        writes one corpus:{version} item per index build
  │
  └── 'derived' source  — fallback: aggregated from mainindex:{version} entries
                           when the indexer item is not yet present
  ▼
services/documentation.js  (selects full/compact/count tier against the byte budget,
                              re-checked against the overall response size threshold)
```

## MCP Protocol Dual-Era Support

The Read Lambda serves two families of MCP protocol revisions from the single `POST /mcp/v1` endpoint:

- **Legacy era** (`2024-11-05`, `2025-11-25`): a client opens with an `initialize` request and the server answers with an `InitializeResult`.
- **Modern era** (`2026-07-28`): the `initialize` handshake is gone. A client declares the revision on every request and may probe the server with `server/discover`.

Era is a **per-request response-shaping decision**. The Lambda holds no state between requests in either era (no session ID, no SSE stream, no server-initiated requests), so there is no session to scope the decision to. See the [developer guide](docs/developer/mcp-protocol-sources.md) for where each constant lives, the [admin-ops guide](docs/admin-ops/cors-and-response-headers.md) for CORS and header ownership, and the [end-user guide](docs/end-user/supported-protocol-revisions.md) for what a client sees.

### Request path

```text
POST /mcp/v1 body + headers
  │
  ▼
utils/json-rpc-router.js  handleJsonRpc()
  │  parse body → validate JSON-RPC envelope
  │
  ├─ utils/mcp-era.js  resolveEra(method, body, headers)
  │     → { era: 'legacy' | 'modern', declaredRevision }
  │
  ├─ era === 'modern'  → validateHeadersForModern()      -32020 HeaderMismatch on disagreement (HTTP 400)
  │
  ├─ declaredRevision present → negotiateProtocol()       -32022 UnsupportedProtocolVersion if unlisted (HTTP 400)
  │
  ├─ no `id` member    → notification                     HTTP 202, empty body (not dispatched)
  │
  ▼
switch (method)
  ├─ initialize        → initializeResult()   legacy envelope
  ├─ server/discover   → discoverResult()     modern envelope
  ├─ tools/list        → toolsListResult()    envelope chosen by era
  └─ tools/call        → toolsCallResult()    envelope chosen by era
```

All envelope shaping lives in the formatters in `utils/mcp-protocol.js`. Controllers return data and never construct a protocol envelope.

A message with no `id` is a notification: after the header and revision checks it gets HTTP 202 with no body, and it is never dispatched. A notification that fails those checks still gets `-32020` or `-32022` (HTTP 400, no `id`).

HTTP status is 200 for every result and every JSON-RPC error, with three exceptions: `-32022` and `-32020` use 400 (the specification requires it), and an accepted notification uses 202. The router owns the status (`PROTOCOL_ERROR_HTTP_STATUS` in `utils/json-rpc-router.js`); `utils/mcp-era.js` only builds the `-32020` error object.

An error for a request whose `id` cannot be read carries no `id` member, never `id: null`, because no MCP schema accepts `null`. A request whose `id` is present but is not a string or an integer is rejected with `-32600` (HTTP 200, no `id`).

### Other methods and the edge

Only `POST` reaches the Read Lambda on `/mcp/v1`. API Gateway answers the CORS `OPTIONS` preflight and every other method itself: for the other methods, a catch-all `x-amazon-apigateway-any-method` mock returns `405` with `Allow: POST` and a JSON body. No Lambda runs, no key is checked, and nothing is written to the rate-limit table. A request that matches no operation (an unknown path, or an unsupported method on a path other than `/mcp/v1`) is answered by the `MISSING_AUTHENTICATION_TOKEN` gateway response, which `template-openapi-spec.yml` overrides to return `400` instead of the default `403`.

The edge constrains these statuses. CloudFront rewrites every origin `403` and `404` to `/index.html` with HTTP `200`, so no API response may use either one. The Auth function returns `422` for "User not found" and `400` for a request that matches none of its routes. See [CloudFront turns 403 and 404 into the landing page](docs/admin-ops/cors-and-response-headers.md#cloudfront-turns-403-and-404-into-the-landing-page).

### Era resolution

`resolveEra()` reads the declared revision from the `MCP-Protocol-Version` header, then from `params._meta["io.modelcontextprotocol/protocolVersion"]` (a top-level `_meta` is also accepted). The header wins if both are present. A blank value counts as not declared.

| Condition | Era | Notes |
|-----------|-----|-------|
| `method` is `initialize` | legacy | The revision comes from `params.protocolVersion`; see the counter-offer rule below |
| `method` is `server/discover` | modern | Always answered, even if the declared revision is unlisted |
| Declared revision is in the modern list | modern | |
| Declared revision is in the legacy list | legacy | |
| Declared revision is in neither list | modern | Rejected with `-32022` before dispatch |
| Nothing declared, any other method | legacy | A legacy client sends `initialize` once and nothing afterward, so silence means legacy |

### Version negotiation

- **Header or `_meta` declaration.** `negotiateProtocol()` checks it against `SUPPORTED_PROTOCOL_VERSIONS`. An unlisted value returns `-32022` with HTTP 400 and `data.requested` (what the client sent) and `data.supported` (the advertised list, in order), the key names the `2026-07-28` schema defines for `UnsupportedProtocolVersionError`. This applies to every method, `initialize` included, except `server/discover`, which is always answered with HTTP 200.
- **`initialize` handshake.** `params.protocolVersion` is never rejected. A supported revision is echoed back. Otherwise the server offers the highest legacy revision that is not newer than the one requested, or the highest legacy revision when the request is newer than everything supported. A client on an in-between revision is therefore offered one it is likely to understand, and clients that worked before this release keep working.

### What differs between the eras

| Method | Legacy | Modern |
|--------|--------|--------|
| `initialize` | `protocolVersion`, `capabilities`, `serverInfo`, `instructions` | Not used |
| `server/discover` | Always answered in the modern shape, regardless of era | `supportedVersions`, `capabilities`, `instructions`, `ttlMs`, `cacheScope`, `resultType`, `_meta` |
| `tools/list` | `{ tools }` | `tools`, `ttlMs`, `cacheScope`, `resultType`, `_meta` |
| `tools/call` | `{ content }` | `content`, `resultType`, `_meta` |

Modern results carry `resultType: "complete"` and the server identity under `_meta["io.modelcontextprotocol/serverInfo"]`. Legacy results carry neither. `ttlMs` (10 minutes) and `cacheScope` (`"public"`) on `tools/list` and `server/discover` are advisory for the client. Both results are identical for every caller, so a shared cache may reuse them. The Lambda does not cache `tools/list` itself.

`Tool.title` and `Tool.annotations` are emitted by `tools/list` only when the declared revision is `2025-11-25` or `2026-07-28`. A request that declares no revision, or `2024-11-05`, receives the baseline fields only.

### Shared sources

| Value | Defined in | Read by |
|-------|-----------|---------|
| Supported, legacy, and modern revision lists | `utils/mcp-protocol.js` | `getCapabilities()`, `negotiateProtocol()`, `utils/mcp-era.js` |
| Server name and version | `utils/mcp-protocol.js` (`SERVER_NAME`, `SERVER_VERSION`) | Every formatter, through `getCapabilities()` |
| `instructions` string | `config/server-instructions.js` | `getCapabilities()` only |
| Release version | `config/release-version.js` (generated at build) | `SERVER_VERSION` |

`getCapabilities()` is the one function that assembles `supportedVersions`, `capabilities`, `serverInfo`, and `instructions`. Both `initializeResult()` and `discoverResult()` read from it, so the two eras cannot diverge. Tests assert each value has a single definition.

### Advertising a revision

A revision is added to `SUPPORTED_PROTOCOL_VERSIONS` only once every field it requires is implemented and tested. A legacy client cannot fall forward from a half-implemented advertisement, so partial support is worse than none. `mcp-era.js` may *recognize* a revision (route it to an era) before it is advertised.

## Authentication and Access Tiers

The application implements a four-tier access model. Authentication is opt-in: requests without an API key are served at the public tier.

```mermaid
flowchart TD
    A[Incoming Request] --> B{API Key<br/>in header?}
    B -->|No| C[Public Tier<br/>IP-based identity]
    B -->|Yes| D[HMAC-SHA256 hash<br/>with salt from SSM]
    D --> E{KEY# record<br/>in Users table?}
    E -->|No| F[401 Unauthorized]
    E -->|Yes| G{tierExpiresAt<br/>passed?}
    G -->|No| H[Use stored tier]
    G -->|Yes| I["Downgrade to registered<br/>or restore a remembered tier<br/>(written back once)"]
    H --> J[Rate Limit Check]
    I --> J
    C --> J
    J -->|Allowed| K[Process MCP Request]
    J -->|Exceeded| L[429 Too Many Requests<br/>+ Retry-After header]
```

### Regional endpoint and client identity

The public tier is rate limited per client address, so the address must be one the caller cannot choose. The two settings that decide it are one change:

- `WebApi` is a `REGIONAL` API (`EndpointConfiguration.Type`).
- `CACHE_DATA_TRUSTED_PROXY_HOPS` is `0` on the Read and Auth functions, set in each function's own environment.

With count `0`, `@63klabs/cache-data`'s `getClientIp()` returns `requestContext.identity.sourceIp`, the peer address API Gateway records. On a Regional API that is the caller, whether the request comes through CloudFront or straight to the `execute-api` URL. The Read handler passes it to `AuthResolver.resolveAuth()`, and `utils/client-address.js` turns it into the bucket key: an IPv4 address is its own key, an IPv4-mapped IPv6 address counts as its IPv4 address, and any other IPv6 address is counted by its `/64` prefix. A request with no usable address is refused with `429` and no counter is written.

No code reads a forwarding header. A Regional API with a count of `1` or more would read `X-Forwarded-For`, which a caller writes on the raw URL, and an edge-optimized API with count `0` would put every caller of an edge in one bucket. An architecture test (`tests/unit/architecture/endpoint-and-client-address.test.js`) reads the template and fails if either setting changes alone.

#### Verified ingress (origin protection)

A Regional API leaves the raw `execute-api` URL reachable. When the template parameter `ApiIsBehindCloudFront` is `true` (default `false`), a request must prove it came through the stage's CloudFront distribution. The application stack creates a Secrets Manager secret, `Prefix-ProjectId-StageId-OriginSecret`, in every stage (a generated string, never an output). The Atlantis network template (v0.2.0, `ApiOriginProtection=true`) makes the distribution send it in the `X-Atlantis-Origin-Secret` header. With the flag `true`, the Read and Auth functions receive `CACHE_DATA_INGRESS_SECRET_NAME` (the secret's ARN) and may read that one secret.

`@63klabs/cache-data` decides whether a request is verified (`ClientRequest.isIngressVerified()`); the application never reads the header or compares the secret. A guard, `utils/ingress-guard.js` (one copy in each function, identical on purpose), runs right after the `ClientRequest` and `Response` are created and before `resolveAuth`, the rate limiter, and the router. An unverified request gets HTTP `401` with `Cache-Control: no-store` and a JSON `message`, reads no Users record, and writes no rate-limit counter. The status is `401` and not `403` or `404` because the distribution rewrites those two to the landing page with HTTP `200`. An unreadable or unloaded secret is treated as unverified. In the Auth function the guard sits inside the API Gateway branch only, so Cognito trigger events are never refused. Requests API Gateway answers without a function (the CORS preflight and the `405` for a `GET` to `/mcp/v1`) are unaffected.

A metric filter on the Read function's log group counts cache-data's `INGRESS_UNVERIFIED` line as `UnverifiedRequestCount` in the `Prefix-ProjectId/Ingress` namespace; there is no alarm. PostDeploy sub-check `O1.1` proves that a request to the raw endpoint without the secret gets `401`. The rollout order per stage is the application with the flag `false`, then the network stack with `ApiOriginProtection=true`, then the flag `true`. See [Ingress and client address](docs/admin-ops/ingress-and-client-address.md#origin-protection) for the rollout, rollback, and rotation.

See [Ingress and client address](docs/admin-ops/ingress-and-client-address.md) for operators and [Client address](docs/developer/client-address.md) for developers.

### Tier Definitions

| Tier | Identity | Rate Limit | Window | How to Obtain |
|------|----------|-----------|--------|---------------|
| **public** | Client IP | 50 requests | 60 min | Default (no key) |
| **registered** | Cognito sub | 100 requests | 60 min | Free registration + email verification |
| **paid** | Cognito sub | 3,000 requests | 1,440 min (24h) | Voucher code redemption |
| **private** | Cognito sub | 6,000 requests | 1,440 min (24h) | Allowed domain auto-promotion or admin |

### API Key Format

- Format: `atl_` + 32 random hex characters (e.g., `atl_a1b2c3d4...`)
- Stored as HMAC-SHA256 hash in DynamoDB (raw key never persisted)
- Sent via `Authorization: Bearer atl_...` or `X-API-Key: atl_...` header
- Displayed to user exactly once at registration; can be regenerated

### Registration Flow

```mermaid
sequenceDiagram
    participant U as User (Browser)
    participant S as Static Site
    participant C as Cognito
    participant AL as Auth Lambda
    participant DB as Users Table
    participant SSM as SSM Params

    U->>S: Visit /register/
    U->>C: Sign up (email + password)
    C->>U: Verification email
    U->>C: Confirm email code
    C->>AL: PostConfirmation trigger
    AL->>SSM: Get hash salt, blocked/allowed domains
    AL->>AL: Check domain restrictions
    AL->>AL: Generate API key (atl_ + 32 hex)
    AL->>AL: HMAC-SHA256 hash key
    AL->>DB: Store KEY#<hash> record
    AL->>C: Update custom:tier, custom:api_key
    AL-->>C: Return event with rawApiKey
    C-->>U: Confirmation complete
    U->>S: Visit /profile/
    S->>C: Authenticate (SRP)
    S->>S: Display API key (once)
```

### SSM Parameters for Authentication

| Parameter | Purpose | Default |
|-----------|---------|---------|
| `Mcp_ApiKeyHashSalt` | HMAC key for API key hashing | Auto-generated 256-bit hex |
| `Mcp_AllowedPrivateDomains` | Email domains for auto private tier | `BLANK` |
| `Mcp_BlockedEmailDomains` | Blocked email domains | `BLANK` |
| `Mcp_AllowedEmailDomains` | Allowed email domains (allowlist) | `BLANK` (all allowed) |
| `Mcp_BlockedCountries` | Blocked country codes (ISO 3166-1 alpha-2) | `BLANK` |
| `Mcp_AllowedCountries` | Allowed country codes | `BLANK` (all allowed) |

## Data Stores

### DynamoDB Tables

```text
┌─────────────────────────────────────────────────────────────────────┐
│  Users Table (Prefix-ProjectId-StageId-Users)                       │
│  Billing: PAY_PER_REQUEST                                           │
│                                                                     │
│  Partition Key: pk (String)                                         │
│  GSI: email-index (email → all attributes)                          │
│  TTL: ttl                                                           │
│                                                                     │
│  Record Types:                                                      │
│  ├─ KEY#<hmac_sha256_hash>                                          │
│  │   { email, tier, cognitoSub, createdAt, keyExpiresAt,            │
│  │     accountCreatedAt, tierExpiresAt, ttl,                        │
│  │     fallbackTier, fallbackExpiresAt }                            │
│  └─ VOUCHER#<code>                                                  │
│      { targetTier, durationDays, maxUses, currentUses,              │
│        expiresAt, createdBy }                                       │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│  Sessions Table (Prefix-ProjectId-StageId-sessions)                 │
│  Billing: PAY_PER_REQUEST                                           │
│                                                                     │
│  Partition Key: pk (String)                                         │
│  TTL: ttl                                                           │
│                                                                     │
│  Stores per-client rate limit counters with atomic updates.         │
│  One record per identity, tier, and window. Key: HMAC-SHA-256,      │
│  keyed by the session hash salt, of rl2|tier|window start|identity  │
│  (64 hex). A tier change starts a fresh count for the new tier.     │
│  TTL auto-cleans expired windows.                                   │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│  DocIndex Table (Prefix-ProjectId-StageId-DocIndex)                 │
│  Billing: PAY_PER_REQUEST                                           │
│                                                                     │
│  Partition Key: pk (String)                                         │
│  Sort Key: sk (String)                                              │
│  TTL: ttl                                                           │
│                                                                     │
│  Stores indexed documentation: main index entries, search           │
│  keywords, per-section metadata, per-file document bodies, and      │
│  version pointers. Populated by the Doc Indexer Lambda on schedule. │
└─────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────┐
│  Cache-Data Table (cross-stack import: Prefix-CacheDataDynamoDbTable)│
│                                                                      │
│  Shared caching layer from @63klabs/cache-data package.              │
│  DynamoDB stores cache metadata; S3 stores large cached responses.   │
│  Imported via CloudFormation cross-stack references.                 │
└──────────────────────────────────────────────────────────────────────┘
```

#### User record lifecycle

A `KEY#` record is the API key, the tier, and the account in one item. Three dates describe it:

| Attribute | Meaning |
|-----------|---------|
| `createdAt` | When the current key was issued |
| `keyExpiresAt` | When the current key stops working: 120 days after issue. Written once, when the key is issued (registration or regeneration). Nothing else writes it, so use, vouchers, and tier changes never extend it |
| `accountCreatedAt` | When the account was first registered ("Member since"). Written at registration and copied when a key is regenerated |
| `ttl` | The **Account lifetime**, in epoch seconds. When it passes, DynamoDB deletes the record |

A record created before this change has no `keyExpiresAt`. The **Legacy rule** gives it a key expiry of the
later of `createdAt` plus 120 days and the **Grace date** (`LEGACY_KEY_GRACE_DATE` in the `tier-common`
layer's `key-expiry.js`, `2027-01-31T00:00:00Z`), so every existing key gets at least the Grace date. A
legacy record without a usable `createdAt` gets the Grace date. Each release made while the Legacy rule
exists checks that the Grace date is at least 30 days away (see the release process).

**Read Function.** It resolves the record once per request (`auth-resolver.js` calls `resolveKeyExpiry` and
`resolveRecordTier` from the `tier-common` layer). A key that is expired, or whose `keyExpiresAt` does not
parse, is refused with HTTP 401, JSON-RPC code `-32001`, and the message "API key expired", before any
write: a refused request does not change `ttl`. The same applies to an unknown key. For a key that is
active, every response, including the 429 response, carries the `X-MCP-Key-Expires` header with the key
expiry as an ISO 8601 UTC string. The 401 response does not.

For an active key the function makes at most one background, fire-and-forget write, chosen by the result.
If the tier has lapsed, it writes the **Downgrade**: the record becomes `registered` with `tierExpiresAt`
cleared, or, when the user has a remembered lower tier (`fallbackTier`, `fallbackExpiresAt`) that still
applies, that tier is restored with its own end date. Either way `ttl` is set 120 days ahead and the two
fallback attributes are removed. Otherwise, any tier with fewer than 90 days of `ttl` left is renewed to
120 days ahead (the **Renewal rule**), with or without an end date, so an account is kept while the key is
in use. Both writes are conditional: the Downgrade only if `tier` and `tierExpiresAt` are still what was
read, and the renewal only if the record still exists, so a renewal cannot recreate a record that key
regeneration has deleted. A write that loses its condition is skipped (logged at debug level), and the next
request retries while the condition still holds. The Read Function's role allows this and nothing more:
`UsersTableAuthRead` (`GetItem` on `KEY#*`, nine named attributes: `pk`, `tier`, `tierExpiresAt`, `ttl`,
`cognitoSub`, `fallbackTier`, `fallbackExpiresAt`, `keyExpiresAt`, and `createdAt`) and
`UsersTableAuthUpdate` (`UpdateItem` on `KEY#*`, limited to `tier`, `tierExpiresAt`, `ttl`, `fallbackTier`,
and `fallbackExpiresAt`). The Read Function never writes `keyExpiresAt`, `createdAt`, or `accountCreatedAt`.

**Auth Function.** It changes the record only on request from the signed-in user. The account is extended by
these **qualifying activities**, and by nothing else:

- a request with an active key, through the Read Function's renewal or Downgrade (above)
- a profile sign-in: a successful `GET /mcp/auth/profile` applies the Renewal rule, conditional on the
  record still existing and on its `cognitoSub` matching the signed-in user. If the write fails or the
  owner differs, the profile is still returned and `PROFILE_SIGNIN_RENEWAL_SKIPPED` is logged
- key regeneration
- voucher redemption
- an administrator's tier change (see [user management](docs/admin-ops/user-management.md#change-a-users-tier))

A refused sign-in, an expired, malformed, or unknown key, and a failed profile request change nothing.
Because `ttl` outlives `keyExpiresAt`, a user whose key has expired keeps the account, the tier, and the
Cognito login for 90 to 120 days after the last qualifying activity, and regenerates a key from the profile
page. Regeneration finds the record by the signed-in user and does not look at the key's state, so an
expired key can be replaced.

Voucher redemption never lowers a tier or shortens an end date: a higher tier applies and remembers the
tier it replaces, the same tier extends to the later end date, and anything else is rejected with HTTP 400
without using up the voucher. The write is conditional on the `tier` and `tierExpiresAt` it read, and a
conflict returns HTTP 409. Key regeneration deletes the old record and writes a new one with a fresh
`createdAt`, `keyExpiresAt`, and `ttl`, copying the tier, end date, fallback attributes, and
`accountCreatedAt` (a legacy record without it gives its `createdAt`). The profile returns the key's dates
and `keyState`, the resolved tier and its end date, and the tier that follows it. It shows the tier from the
same `tier-common` rule, and Cognito `custom:tier` is a display hint that can be stale after a lapse.

**Cleanup.** When `ttl` passes, DynamoDB deletes the record. The delete is published on the table's stream
(`OLD_IMAGE`), and the Cleanup Function removes the matching Cognito user, for TTL deletions of `KEY#`
records only. An account with no qualifying activity for 120 days therefore loses both its record and its
Cognito account. A key alone stops after 120 days, whatever its use, while the account lives on.

#### DocIndex Table Item Shapes

The DocIndex table is single-table design: every item type shares the table but is distinguished by its `pk`/`sk` prefix.

| Item | `pk` | `sk` | Notes |
|------|------|------|-------|
| Content metadata | `content:{hash}` | `v:{version}:metadata` | One per indexed section. `hash` = SHA-256(contentPath) truncated to 16 hex. Carries `title`, `excerpt`, `type`, `subType`, `repository`, `owner`, `keywords`, plus `githubUrl`, `repositoryType`, `namespace`, and `documentHash` (each `null` when not derivable). |
| Document body | `document:{fileHash}` | `content` | One per source **file** (not per section), version-less. `fileHash` = SHA-256(`{org}/{repo}/{filePath}`) truncated to 16 hex. Holds the raw file text plus `githubUrl`/`repositoryType`/`namespace`/`repository`/`owner`. Upserted on every build with a refreshed 7-day TTL; a file no longer present in a build simply expires via TTL (no orphan-delete pass). Read by the `get_document`/`get_document_chunk` tools. |
| Search keyword | `search:{keyword}` | `v:{version}:{hash}` | One per keyword per section, with a pre-computed `relevanceScore`/`typeWeight` and (as of this change) the section's `type`/`subType`, enabling filter push-down before metadata is fetched. |
| Main index | `mainindex:{version}` | `entries` / `entries:{n}` | Chunked manifest of all indexed content paths for a version. |
| Version pointer | `version:pointer` | `active` | Points to the currently active index version; optionally carries embedding model/dimensions when semantic indexing is enabled. |

The former per-section, per-version body item (`content:{hash}` / `v:{version}:content`) no longer exists — it had no reader and duplicated storage across versions. Source bodies are now stored once per file under the version-less `document:{fileHash}` key described above.

### S3 Buckets

- **Template/Starter Buckets** — Source of truth for CloudFormation templates, starter code archives, and agent assets. Configured via the `AtlantisS3Buckets` parameter (an empty list uses `63klabs`).
  - **Enforced:** The Read function serves a configured bucket only while the bucket has the tag `atlantis-mcp:Allow` with the value `true` (case and surrounding spaces are ignored). A bucket with no tags, without the tag, with another value, or whose tags cannot be read is skipped. The check fails closed: any error reading the tags skips the bucket.
  - **Other accounts:** A bucket in another AWS account must grant `s3:GetBucketTagging` on the bucket ARN (`arn:aws:s3:::<bucket>`, no `/*`) to the stage's Read role in its bucket policy, as well as the object read. Without it, the bucket is skipped.
  - **Priority:** `atlantis-mcp:IndexPriority` is optional. It lists namespaces, highest priority first. Listed namespaces that exist in the bucket are searched first, in that order, and all other namespaces follow in S3 order. The tag filters nothing.
  - **IAM:** The Read role can list, read, and read the tags of only the buckets in `AtlantisS3Buckets` (`63klabs` when the list is empty). Bucket actions are granted on bucket ARNs and object reads on `bucket/*` ARNs; the architecture test `tests/unit/architecture/s3-read-access.test.js` in the Read function checks this scoping.
  - **Single check:** `models/s3-common.js` (`S3Common`) holds the one tag check (`checkBucketAccess`, with a per-container Tag cache of 60 s on non-production stages and 300 s on production) and the namespace ordering (`getIndexedNamespaces`). The template, starter, and agent-asset DAOs all call it.
  - **Known limits:** While any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`, because the cache library treats a list with errors as a failed fetch (no cached list: no result, cached for the profile lifetime; cached list: the previous result, extended on each failed refresh). Removing the tag does not stop content that is already cached. See [S3 Bucket Tagging](docs/admin-ops/deployment/s3-bucket-tagging.md#known-limits) and [issue #26](https://github.com/63Klabs/atlantis-mcp/issues/26).
- **Cache-Data Bucket** — Stores large cached responses (cross-stack import from `@63klabs/cache-data` storage stack).
- **Static Hosting Bucket** — Hosts the documentation site and authentication pages. Populated by the post-deploy pipeline.

### SSM Parameter Store

Stores sensitive configuration as SecureString parameters:
- GitHub API token
- Cache encryption key
- API key hash salt (`Mcp_ApiKeyHashSalt`)
- Domain and country restriction lists
- Cognito User Pool ID (for Auth Lambda API endpoints)

### Cognito User Pool

Per-stage user pool managing registration, email verification, and authentication.

- Username attribute: email
- Auto-verified: email
- Custom attributes: `custom:tier` (string), `custom:api_key` (string, stores hash)
- Password policy: 8+ chars, uppercase, lowercase, number, symbol
- Client: no secret (browser SDK), SRP auth + refresh token flows
- Post-Confirmation trigger: Auth Lambda

## Documentation Semantic Search (Bedrock-assisted)

An optional enhancement to the `search_documentation` tool that augments the existing keyword search with Amazon Bedrock semantic retrieval, returning results ranked by meaning rather than exact keyword overlap. It **augments retrieval only** — it never composes answers or synthesizes prose, so it does not supplant the calling agent's reasoning.

The feature **defaults OFF**. When disabled, `search_documentation` behaves byte-for-byte as the current keyword-only implementation: the shared layer is never loaded and no Bedrock or vector clients are constructed. When enabled, it is gated to the paid and private tiers by default (configurable), and the tool name and response contract are unchanged for all callers. Any failure on the semantic path transparently falls back to keyword search.

Operator enablement (parameters, Bedrock model access, region prerequisites) is documented in [DEPLOYMENT.md](DEPLOYMENT.md#enabling-documentation-semantic-search); the retrieval internals and extension points are documented in the [developer guide](docs/developer/documentation-semantic-search.md).

```mermaid
flowchart TD
    subgraph READ["read-function (query path)"]
        H["Handler resolves authInfo.tier"] --> DS["Documentation service"]
        DS --> SS{"selectStrategy<br/>enabled + tier + mode"}
        SS -->|"disabled / keyword / below minTier"| KW["KeywordRetrieval"]
        SS -->|"semantic"| SEM["SemanticRetrieval"]
        SS -->|"semantic-assisted"| ASST["SemanticAssistedRetrieval"]
        ASST --> SEM
        ASST --> AP["AssistProvider<br/>Nova re-rank only"]
        SEM --> EPQ["EmbeddingProvider<br/>embed query (cached)"]
        SEM --> BR["buildResults<br/>enrich to keyword result shape"]
    end

    subgraph INDEX["doc-indexer (index path)"]
        EX["Extract entries"] --> CH{"embeddingInputHash<br/>changed vs prior?"}
        CH -->|"no"| RU["Reuse prior embedding"]
        CH -->|"yes"| EMB["EmbeddingProvider<br/>embed content"]
    end

    subgraph LAYER["doc-ai-common Lambda Layer"]
        VSF["createVectorStore factory<br/>(S3 Vectors only)"]
    end

    KW -->|"keyword query (BatchGetItem)"| DDB[("DocIndex table")]
    BR -->|"content metadata (BatchGetItem)"| DDB
    SEM -->|"vector query"| VSF
    RU --> VSF
    EMB --> VSF
    VSF --> S3V[("S3 Vectors bucket + index")]
    EPQ <--> BEDE[["Bedrock InvokeModel<br/>Titan embeddings"]]
    EMB <--> BEDE
    AP <--> BEDN[["Bedrock InvokeModel<br/>Nova assist"]]
```

### Shared Layer (doc-ai-common)

Shared abstractions ship in a single Lambda Layer (`DocAiCommonLayer`, named `<Prefix>-<ProjectId>-<StageId>-DocAiCommon`) attached to **both** the Read Lambda (query path) and the Doc Indexer Lambda (index path), so the code lives once instead of being duplicated per function. The layer is code only — it has no standing cost and no IAM — so it is attached unconditionally; the `EnableDocAi` condition gates only the billable resources and permissions. At runtime its `nodejs/` contents are extracted to `/opt/nodejs/`. It bundles exactly one production dependency, `@aws-sdk/client-s3vectors` (the S3 Vectors client is too new to be guaranteed in the `nodejs24.x` runtime); every other AWS SDK v3 client is provided by the runtime.

| Module (`nodejs/`) | Component(s) | Responsibility |
|--------------------|--------------|----------------|
| `embedding-provider.js` | `EmbeddingProvider` | Wraps Bedrock `InvokeModel` for Amazon Titan Text Embeddings V2 (`{ inputText, dimensions, normalize: true }`); input truncation to a token budget; lazy client; typed errors |
| `vector-store.js` | `VectorStore`, `createVectorStore` | Storage-agnostic interface plus a factory that always returns `S3VectorStore` (S3 Vectors is the sole backend); typed errors |
| `vector-store-s3.js` | `S3VectorStore` | Maps upsert/query onto the S3 Vectors data plane; metadata filter translation |
| `retrieval-strategy.js` | `KeywordRetrieval`, `SemanticRetrieval`, `SemanticAssistedRetrieval`, `FallbackRetrieval`, `selectStrategy` | Retrieval strategy family, tier-gated selection, and the keyword-fallback wrapper |
| `assist-provider.js` | `AssistProvider` | Wraps Bedrock `InvokeModel` for Amazon Nova Micro; re-rank only (returns an index ordering), never synthesizes prose; deterministic (`temperature: 0`) |

### Query Path (Read Lambda)

The caller's tier is threaded from authentication through to strategy selection: `Routes.process(clientRequest, response, authInfo)` → `json-rpc-router.handleJsonRpc(clientRequest, authInfo)` → `handleToolsCall` sets `props.authInfo` → the documentation controller reads `props.authInfo.tier` → the documentation service calls `selectStrategy({ config, tier, strategies })`. Only the documentation tool consumes the tier today; other tools ignore `props.authInfo`.

`selectStrategy` chooses the semantic path only when the feature is enabled, the retrieval mode is not `keyword`, and the caller's tier rank is at or above `minTier`; otherwise it returns the keyword strategy unchanged. An unknown or missing tier ranks as `public` (fail-secure). When a semantic primary is chosen it is wrapped in a `FallbackRetrieval` so any semantic-path error is logged and degraded to keyword search.

`SemanticRetrieval` embeds the query with `EmbeddingProvider` (caching the vector by normalized query, model, and dimensions to avoid repeat Bedrock calls), queries the active index version through the `VectorStore`, and maps the ranked hits back to the existing result shape via an injected `buildResults`. `buildResults` fetches the same content metadata the keyword path uses (`Models.DocIndex.getContentMetadataByHashes`, keyed by `content:{hash}`) via the shared `batchGetMetadata` helper (chunked `BatchGetItem`, bounded `UnprocessedKeys` retry — see [Batched Metadata Retrieval](#batched-metadata-retrieval) below), so semantic and keyword results are indistinguishable in shape; the cosine `score` becomes `relevanceScore`. Results are cached through the existing `documentation-index` cache profile, with a cache-key discriminator (`mode|tier` when enabled, `keyword` when disabled) so a paid/private semantic hit is never served to a below-tier keyword caller.

#### Batched Metadata Retrieval

Both the keyword path (`queryIndex`) and the semantic/assisted enrichment path (`getContentMetadataByHashes`) fetch content metadata through a shared `batchGetMetadata(tableName, version, hashes)` helper in `read-function/models/doc-index.js` instead of one serial `GetItem` per hash. The helper builds `content:{hash}/v:{version}:metadata` keys, chunks them at the 100-key `BatchGetItem` limit, issues chunks in parallel, and retries only `UnprocessedKeys` with a bounded number of attempts and exponential backoff (never an unbounded loop). Because `BatchGetItem` can return items out of order or omit missing keys, both callers re-sort by their pre-fetch ranking (relevance score or vector rank) after the fetch, so a hash with no stored metadata (e.g. a superseded or partial index) is simply omitted rather than failing the request.

For the keyword path, `type`/`subType` filters are pushed down onto the ranked hash set — using `type`/`subType` now carried on each `search:{keyword}` entry — *before* the `batchGetMetadata` call, so a filtered query reads fewer metadata items without changing which results are returned versus post-fetch filtering. After enrichment, an `EXACT_PHRASE_BOOST` (20, matching the indexer's former `SCORE_WEIGHTS.exactPhrase`) is added to any candidate whose `title` or `excerpt` contains the normalized full query phrase, and candidates are re-sorted by final relevance descending — this changes ordering only, never membership, and never affects the semantic path. The search envelope also gains two additive, optional fields: `availableFilters` (distinct `type`/`subType` values with counts over the matched set) and a "narrow by type/subType" nudge appended to `suggestions` once `totalResults` is large.

### Index Path (Doc Indexer)

When the feature is enabled, after extraction the indexer computes an `embeddingInput` (title + excerpt + content, truncated) and an `embeddingInputHash` per entry. If a prior-version vector exists with the same `embeddingInputHash`, model, and dimensions, the embedding is reused (no Bedrock call); otherwise the entry is embedded via `EmbeddingProvider`. Vectors are upserted to the configured store, and the index version metadata records the embedding model and dimensions used. When the feature is disabled, the entire embedding phase is skipped and the indexer behaves exactly as it does today.

### Configuration Axes and Layered Fallback

One configuration axis selects retrieval behavior (mirrored to the Read Lambda settings and the Doc Indexer settings loader so the two functions stay in lockstep):

- **Retrieval mode** (`DOC_AI_RETRIEVAL_MODE`): `keyword` | `semantic` | `semantic-assisted`. Defaults to `keyword`.

S3 Vectors is the sole vector-store backend — there is no vector-store selection axis or setting. Fallback is layered and never fails the request: a semantic error degrades to keyword search; an assist-model error in `semantic-assisted` mode degrades to plain semantic results. Settings validation warns and applies documented defaults rather than throwing.

### S3 Vectors Provisioning

Semantic and semantic-assisted retrieval use a single S3 Vectors vector bucket and index. S3 Vectors has no native CloudFormation resource type, so the vector bucket and index are provisioned by a Lambda-backed custom resource (`Custom::S3VectorIndex`, resource `DocAiVectorIndex`) whose handler (`S3VectorsProvisioner`) owns the full create/update/delete lifecycle. The index is created with the `cosine` distance metric and the configured dimension (both immutable — a change forces index replacement). All S3 Vectors infrastructure — the provisioner function, its role and log group, and the custom resource — is gated by the `EnableDocAiIsTrue` condition, so a default (disabled) deploy creates no AI resources. There is no DynamoDB vector-store backend; the DocIndex table stores keyword search entries, per-section metadata, and per-file document bodies only (see [Data Stores](#data-stores)).

Runtime IAM is delivered as two condition-gated policies with no wildcards: `ReadDocAiPolicy` grants the Read Lambda `bedrock:InvokeModel` on the specific embedding and assist model ARNs plus `s3vectors:QueryVectors` on the one resolved index ARN; `DocIndexerDocAiPolicy` grants the Doc Indexer `bedrock:InvokeModel` on the embedding model ARN plus `s3vectors:PutVectors`/`GetVectors`/`ListVectors`/`DeleteVectors` on that index ARN. When the feature is disabled, neither policy exists.

### Cross-Region Bedrock Access

The two Bedrock model types reach other regions differently because embedding models and assist models have different cross-region capabilities. The embedding client (Titan v2) can be pinned to a fixed alternate region via `DocAiEmbeddingRegion` (env var `DOC_AI_EMBEDDING_REGION`), which overrides the Lambda's deployment region and is used when the embedding model is not available where the stack is deployed. Embedding models cannot use Bedrock cross-region inference profiles, so this hard client-side region pin is the only cross-region option for embeddings; the embedding-model IAM ARN in both policies follows the same region. The assist model instead uses AWS server-side cross-region routing through an inference profile, and this is the out-of-the-box default: `DocAiAssistModel` defaults to the Geo-US inference-profile invoke ID `us.amazon.nova-micro-v1:0` and `DocAiAssistProfileRegions` defaults to `us-east-1,us-east-2,us-west-2`, so a default deploy in any of those regions can invoke Amazon Nova Micro without further configuration. When `DocAiAssistProfileRegions` is non-empty, `ReadDocAiPolicy` grants the `DocAiAssistModel` inference-profile ARN in the deployment region plus the plain foundation-model ARN named by `DocAiAssistFoundationModel` (default `amazon.nova-micro-v1:0`) restricted to the listed regions via the `aws:RequestedRegion` condition key (no client-side region override). Setting `DocAiAssistProfileRegions=""` and `DocAiAssistModel` to a plain foundation-model ID reverts to a single in-region grant. See DEPLOYMENT.md for parameter and region-availability guidance.

### Observability

When enabled, CloudWatch metric filters on the Read Lambda log group publish usage/cost signal to the `<Prefix>-<ProjectId>/DocAi` namespace: `SemanticAssistedUsageCount` and `SemanticAssistedUsageS3Vectors` (both track the same events, since S3 Vectors is the sole backend), and `SemanticDegradeCount` (assist re-rank fell back to plain semantic). A `SemanticAssistedUsageDynamoDb` filter also exists but never matches now that the DynamoDB vector-store backend has been removed. The `DOC_AI_USAGE` usage line is emitted at INFO level (visible in production); the degrade line is WARN level. These filters are gated by `EnableDocAiIsTrue`, so nothing is created when the feature is off.

## Static Site

The static documentation site is hosted on S3 and includes both generated API documentation and authentication pages.

```text
Static Site Structure:
├── index.html                    # Landing page with "Manage Account" link
├── css/index.css                 # Shared styles
├── js/
│   └── password-validator.js     # Shared password validator (register, forgot-password, profile)
├── forgot-password/index.html    # Self-service password reset wizard (request → confirm → success)
├── login/index.html              # Cognito sign-in form
├── profile/index.html            # User profile, API key display, voucher redemption, change password
├── register/index.html           # Cognito sign-up form
├── docs/
│   ├── index.html                # Documentation index
│   └── rate-limits/index.html    # Rate limit tiers documentation
├── api-docs/                     # Generated Redoc API reference (from OpenAPI spec)
└── [topic]/                      # Generated HTML from Markdown docs (tools, integration, etc.)
```

The authentication pages use the `amazon-cognito-identity-js` browser SDK, loaded from jsDelivr at a pinned version with a Subresource Integrity hash. Their submit buttons stay disabled until the SDK has loaded (see [docs/developer/static-site-cdn-scripts.md](docs/developer/static-site-cdn-scripts.md)). Rate limit values and other configuration are injected at deploy time from `settings.json` via token replacement in the post-deploy scripts.

`public/js/password-validator.js` is a shared asset referenced by the register, forgot-password, and profile pages. It exposes `window.PasswordValidator` and must stay behaviorally identical to `src/lambda/auth-function/utils/password-validator.js`; drift between the two is detected by Property 1 in `tests/register/registration-validation.property.jest.mjs`. Because `apply-settings.js` processes only `.html` and `.json` files, the shared `.js` asset cannot carry `{{{settings.*}}}` tokens — cache-busting is handled by the `?v={{{settings.assetVersion}}}` query string on each referencing `<script src>` tag.

## Post-Deploy Pipeline

After the CloudFormation stack deploys, a separate CodeBuild project runs the post-deploy buildspec to generate and publish the static documentation site, then verify the deployed stage.

```text
┌──────────────────────────────────────────────────────────────────────┐
│  01-export-api-spec.sh                                               │
│  Query CloudFormation for the REST API ID, then export the resolved  │
│  OpenAPI 3.0 spec from API Gateway as JSON                           │
└────────┬─────────────────────────────────────────────────────────────┘
         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  02-generate-api-docs.sh                                             │
│  Resolve $ref pointers in the exported spec and generate a           │
│  single-page Redoc HTML site                                         │
└────────┬─────────────────────────────────────────────────────────────┘
         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  03-generate-markdown-docs.sh                                        │
│  Convert end-user Markdown docs (tools, integration, use-cases,      │
│  troubleshooting) to HTML via Pandoc                                 │
└────────┬─────────────────────────────────────────────────────────────┘
         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  04-consolidate-and-deploy.sh                                        │
│  Merge API docs, Markdown HTML, static assets, and auth pages into   │
│  a final directory. Apply settings.json token replacement. Sync to   │
│  the S3 static hosting bucket (documentation site + auth pages).     │
└────────┬─────────────────────────────────────────────────────────────┘
         ▼
┌──────────────────────────────────────────────────────────────────────┐
│  05-verify-deployment.sh                                             │
│  Read the skip switch and verification key from SSM, then smoke-test │
│  the deployed stage through the raw API Gateway URL and, when the    │
│  stage has a custom domain, the edge URL. A core failure fails the   │
│  build and blocks promotion.                                         │
└──────────────────────────────────────────────────────────────────────┘
```

Three packages are installed, linted, tested, and audited in the `pre_build` phase, before any script runs. Each installs with `npm ci --include=dev --ignore-scripts` (`NODE_ENV=production` would otherwise skip the pinned dev dependencies, and install scripts are off because dev tools run with the build role's credentials). A failing step stops the build before the site is built or published:

- `application-infrastructure/src/static`: the static site, linted, tested with jsdom, and audited (production dependencies at `high`, all dependencies at `critical`).
- `application-infrastructure/tests/postdeploy-verify`: the tests for the verifier that `05-verify-deployment.sh` runs. Its lint also covers `postdeploy-scripts/*.js`. The package also tests the API page generator (`postdeploy-scripts/resolve-and-render-spec.js`).
- `application-infrastructure/tests/postdeploy`: the tests for the post-deploy scripts, their Node helpers, the landing page, and this buildspec. Scripts `01` to `04` run against fixtures with stub `aws` and `pandoc` commands, and every numbered script gets convention checks. A failing step stops the build before any script runs, so the site is not published and `05-verify-deployment.sh` does not run.

Because `05-verify-deployment.sh` runs last, the documentation site is already published when verification runs. For how verification works, see [Post-deploy verification (developer)](docs/developer/post-deploy-verification.md). For operating it (skip switch, reading results, retrying), see [Post-deploy verification (admin-ops)](docs/admin-ops/post-deploy-verification.md).

## Build Pipeline

The main build (`buildspec.yml`) runs during the CodePipeline deploy phase:

1. **Install** — Node.js + Python runtimes, npm dependencies, pip dependencies for build scripts
2. **Pre-build** — Run the Python unit tests for the build scripts; run the repository checks (skill format and the pipeline guard test); lint, test, and audit all Lambda functions and layers (a failing test or audit stops the build); create SSM parameters (hash salt, domain lists) if they don't exist
3. **Build** — Package Lambda functions, run `sam build`
4. **Post-build** — SAM package and prepare artifacts

SSM parameters are created using the `generate-put-ssm.py` build script, which only writes parameters that don't already exist (no overwrites).

## Environment Strategy

| Branch | StageId | DeployEnvironment | Characteristics |
|--------|---------|-------------------|-----------------|
| test   | test    | TEST              | Immediate deploys, short log retention, verbose logging, one alarm without actions (the Version alarm), no dashboards |
| beta   | beta    | PROD              | Gradual deploys, long log retention, alarms, dashboards |
| main   | prod    | PROD              | Gradual deploys, long log retention, alarms, dashboards |

Production environments use CodeDeploy gradual deployment (`Linear10PercentEvery3Minutes` by default) with automatic rollback on CloudWatch alarm triggers. API Gateway invokes the Read Function through its `live` alias, so the gradual deployment applies to API traffic; for the length of a shift two versions answer requests. The Auth and other functions deploy at once.

### Conditional Resources (PROD only)

- CloudWatch Alarms: Read Lambda version errors (the only alarm in the Read function's CodeDeploy deployment group), Read Lambda errors, Read Lambda latency, API Gateway errors, Doc Indexer errors
- SNS Topics: Email notifications on alarm triggers
- CloudWatch Dashboard: Operational visibility across all components

TEST stacks create one of these resources, the Read Lambda version errors alarm, with its actions disabled and outside the deployment group.

## Monitoring

### CloudWatch Alarms (Production)

| Alarm | Metric | Threshold | Period |
|-------|--------|-----------|--------|
| Read Lambda Version Errors (deployment group) | Errors (Sum), the version being deployed | > 0 | 1 min |
| Read Lambda Errors (email and dashboard only) | Errors (Sum) | > 1 | 15 min |
| Read Lambda Latency | Duration (Avg) | > 5,000 ms | 5 min (2 eval periods) |
| API Gateway Errors | Errors (Sum) | > 1 | 15 min |
| Doc Indexer Errors | Errors (Sum) | > 1 | 15 min |

The Version alarm is the only alarm CodeDeploy checks during the Read function's shift. TEST creates only the Version alarm, without actions, and it never stops a deploy there.

### Observability

- **X-Ray Tracing** — Enabled for API Gateway and Lambda functions environments
- **Lambda Insights** — CloudWatch Lambda Insights layer enabled on all Lambda functions environments
- **Structured Logging** — JSON-formatted logs with level, event, and context fields
- **API Gateway Logging** — Access logs (JSON format) and execution logs (optional, admin-enabled)

### X-Ray Downstream Tracing

`Tracing: Active` (see Observability above) makes every Lambda function emit its own X-Ray segment, but that alone does not capture the calls a function makes to downstream AWS services — DynamoDB, S3, Bedrock, S3 Vectors. Downstream visibility requires explicitly wrapping each AWS SDK v3 client with `captureAWSv3Client()` from `aws-xray-sdk-core`, a package the Lambda managed Node.js runtime does not provide; it must be declared as a production dependency wherever it's used.

**Helper duplication, not sharing.** A single `captureClient()` helper — it applies `captureAWSv3Client()` when tracing is enabled and the X-Ray SDK is resolvable, and otherwise returns the client unchanged — is implemented once and deliberately copied to four locations rather than consolidated into one shared module:

```text
src/lambda/layers/doc-ai-common/nodejs/xray-capture.js   (embedding-provider.js, assist-provider.js, vector-store-s3.js)
src/lambda/read-function/utils/xray-capture.js           (models/doc-index.js)
src/lambda/doc-indexer/lib/xray-capture.js                (lib/dynamo-writer.js)
src/lambda/auth-function/utils/xray-capture.js            (models/user.js, models/voucher.js)
```

It is duplicated because the Auth Lambda does not attach `DocAiCommonLayer` (only the Read Lambda and Doc Indexer do), so a layer-only helper can never reach it, and the `atlantis-multi-resource-src` steering forbids a shared source directory across function boundaries — code shared across functions must ship as a Lambda Layer or a published package, neither of which fits a ~20-line helper needed by a function that doesn't already consume the layer. The Bedrock and S3 Vectors instrumentation still lives once in the shared layer for its two actual consumers (Read Lambda and Doc Indexer); only the DynamoDB-facing copies in each function are replicated.

**Why a layer-only install of a shared dependency doesn't work.** The `doc-ai-common` layer's `ContentUri` is `src/lambda/layers/doc-ai-common/`, and that directory holds `node_modules/` as a **sibling** of `nodejs/`, not nested inside it. At runtime this extracts to `/opt/node_modules` — **not** `/opt/nodejs/node_modules`:

```text
src/lambda/layers/doc-ai-common/
├── nodejs/            → extracts to /opt/nodejs/
│   ├── embedding-provider.js
│   ├── assist-provider.js
│   └── vector-store-s3.js
└── node_modules/      → extracts to /opt/node_modules/   (NOT /opt/nodejs/node_modules)
```

Layer code itself (running from `/opt/nodejs/`) can resolve `/opt/node_modules` through Node's normal directory walk-up (`/opt/nodejs/node_modules` → `/opt/node_modules` → `/node_modules`). But function code (running from `/var/task/`) and any dependency loaded through `/var/task/node_modules` — including `@63klabs/cache-data` — can never resolve anything under `/opt`, because Lambda only adds `/opt/nodejs/node_modules` to `NODE_PATH`, and this layer's `node_modules` directory isn't structured that way. Consequently, a layer-only install of `aws-xray-sdk-core` would instrument the Bedrock/S3 Vectors clients but leave every function-level DynamoDB client — and `@63klabs/cache-data`'s own X-Ray wrapping — uninstrumented. `aws-xray-sdk-core` is therefore declared as a **production** dependency in each of the four `package.json` files that need it (`read-function`, `auth-function`, `doc-indexer`, `layers/doc-ai-common`), not just the layer.

See [Spec: 0-0-6-xray-downstream-tracing](.kiro/specs/0-0-6-xray-downstream-tracing/) for full design detail, including the `captureClient()` contract and its correctness properties.

## Resource Naming

All resources follow the Atlantis naming convention:

```text
<Prefix>-<ProjectId>-<StageId>-<ResourceId>
```

S3 buckets include AccountId and Region (and optionally, an Organization Prefix) for global uniqueness. S3 Account Regional Namespaces are preferred. See the `validate_naming` MCP tool for programmatic validation of resource names.

## Dependencies

### Runtime

- **Node.js 24.x** — Lambda runtime for all three functions
- **@63klabs/cache-data** — Shared caching layer (DynamoDB + S3)
- **AWS SDK v3** — DynamoDB, SSM, Cognito, S3 clients (available in Lambda runtime)
- **amazon-cognito-identity-js** — Browser SDK for static site authentication pages (loaded from jsDelivr at a pinned version with a Subresource Integrity hash)

### Build/Deploy

- **AWS SAM** — CloudFormation transform for serverless resources
- **Pandoc** — Markdown to HTML conversion for documentation
- **Redoc** — OpenAPI spec to HTML documentation (loaded from the CDN at a pinned version with a Subresource Integrity hash; no CLI install)
- **Python 3** — Build scripts for SSM parameter creation and template configuration

## Operating Cost Estimate

This section estimates the monthly operating cost of the full 63Klabs Atlantis MCP Server application stack. All resources use serverless, pay-per-use pricing with no fixed infrastructure costs. The application can sit completely idle at zero cost.

Prices are for **us-east-1** (N. Virginia). Other regions may vary by up to 25%. Estimates exclude data transfer out, which is negligible for API-only workloads.

### Service Pricing Reference

| Service | Pricing (us-east-1) | Free Tier |
|---------|---------------------|-----------|
| API Gateway (REST) | $3.50 / 1M requests | 1M requests/month (12 months) |
| Lambda requests | $0.20 / 1M requests | 1M requests/month (always free) |
| Lambda compute (ARM) | $0.0000133334 / GB-second | 400K GB-seconds/month (always free) |
| DynamoDB on-demand reads | $0.25 / 1M read request units | 25 RRU/month (always free) |
| DynamoDB on-demand writes | $1.25 / 1M write request units | 25 WRU/month (always free) |
| DynamoDB storage | $0.25 / GB-month | 25 GB (always free) |
| DynamoDB Streams (Lambda trigger) | **Free** | GetRecords invoked by Lambda are not charged |
| SSM Parameter Store (standard) | **Free** | No charge for standard parameters or API calls |
| Cognito User Pool | **Free** up to 50,000 MAUs | 50K MAUs (always free, Lite plan) |
| CloudWatch Logs ingestion | $0.50 / GB | 5 GB/month (always free) |
| CloudWatch Logs storage | $0.03 / GB-month | 5 GB (always free) |
| CloudWatch Alarms | $0.10 / standard alarm | 10 alarms (always free) |
| EventBridge scheduled rules | **Free** | All default bus rules are free |
| X-Ray traces | $5.00 / 1M traces recorded | 100K traces/month (always free) |
| S3 storage (static site) | $0.023 / GB-month | 5 GB (12 months) |

Sources: [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [Lambda](https://aws.amazon.com/lambda/pricing/), [DynamoDB](https://aws.amazon.com/dynamodb/pricing/), [SSM](https://aws.amazon.com/systems-manager/pricing/), [Cognito](https://aws.amazon.com/cognito/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/)

### Application Resources Inventory

| Resource | Type | Billing Model |
|----------|------|---------------|
| WebApi | API Gateway REST API | Per request |
| ReadLambdaFunction | Lambda (1024 MB, ARM, 10s timeout) | Per request + duration |
| AuthLambdaFunction | Lambda (512 MB, ARM, 10s timeout) | Per request + duration |
| CleanupFunction | Lambda (256 MB, ARM, 30s timeout) | Per request + duration |
| DocIndexerFunction | Lambda (1024 MB, ARM, 900s timeout) | Per request + duration |
| UsersTable | DynamoDB (on-demand, GSI, TTL, Streams) | Per read/write |
| DynamoDbSessions | DynamoDB (on-demand, TTL) | Per read/write |
| DocIndexTable | DynamoDB (on-demand, TTL) | Per read/write |
| Cache-Data table + S3 | DynamoDB + S3 (cross-stack) | Per read/write + storage |
| CognitoUserPool | Cognito User Pool | Per MAU |
| SSM Parameters (~8) | SSM Parameter Store (standard) | Free |
| CloudWatch Log Groups (5) | CloudWatch Logs | Per GB ingested |
| CloudWatch Alarms (5 in PROD, 1 in TEST) | CloudWatch Alarms | Per alarm |
| EventBridge Rule (1) | EventBridge scheduled rule | Free |
| S3 Static Site | S3 + CloudFront (separate stack) | Storage + transfer |

### Scenario 1: Minimal Use — Test Instance at Rest

A test environment with no traffic. The Doc Indexer runs weekly. No users are registered. This represents the baseline cost of having the stack deployed.

**Assumptions:**
- 0 API requests
- Doc Indexer runs 4 times/month (weekly), ~60 seconds each at 1024 MB
- 0 registered users (no Cognito MAUs)
- DynamoDB tables exist but have no traffic
- One CloudWatch alarm (the Version alarm, TEST, no actions)
- Minimal log output (~1 KB per indexer run)

| Component | Calculation | Cost |
|-----------|-------------|------|
| API Gateway | 0 requests | $0.00 |
| Lambda — Read, Auth, Cleanup | 0 invocations | $0.00 |
| Lambda — Doc Indexer | 4 invocations × 60s × 1 GB = 240 GB-seconds | $0.00 (free tier) |
| DynamoDB — all tables | ~4 writes + ~4 reads (indexer) | $0.00 (free tier) |
| DynamoDB storage | < 1 MB across all tables | $0.00 (free tier) |
| Cognito | 0 MAUs | $0.00 |
| SSM Parameter Store | Standard params, ~4 reads | $0.00 |
| CloudWatch Logs | < 10 KB total | $0.00 (free tier) |
| CloudWatch Alarms | 1 standard alarm × $0.10 | $0.00 (free tier) |
| EventBridge rule | 1 scheduled rule | $0.00 |
| S3 static site | < 10 MB | $0.00 (free tier) |
| **Total** | | **$0.00 / month** |

The entire application stack costs nothing at rest. Every service is either always-free or within the free tier.

### Scenario 2: Production — 1,000,000 MCP Requests per Month

A production environment serving 1M MCP tool calls per month from AI assistants, plus authentication traffic and background indexing.

**Assumptions:**
- 1,000,000 POST /mcp/v1 requests (Read Lambda)
- 10,000 auth requests (key regeneration, profile, voucher — Auth Lambda)
- Doc Indexer runs daily (30 invocations/month), ~120 seconds each
- 500 registered users, 100 monthly active (Cognito MAUs)
- ~100 TTL-expired user records/month (Cleanup Lambda)
- Average Read Lambda duration: 500 ms at 1024 MB
- Average Auth Lambda duration: 200 ms at 512 MB
- Average log output: ~2 KB per Read Lambda invocation, ~1 KB per Auth invocation
- DynamoDB: each MCP request does ~2 reads (auth lookup + cache check) and ~1 write (session counter); cache misses trigger additional reads/writes
- 50% cache hit rate — 500K requests served from cache, 500K trigger origin fetches with cache writes

| Component | Calculation | Monthly Cost |
|-----------|-------------|-------------|
| **API Gateway** | 1,010,000 requests × $3.50/1M | $3.54 |
| **Lambda — Read** | 1M invocations × $0.20/1M | $0.20 |
| | 1M × 0.5s × 1 GB = 500K GB-sec × $0.0000133334 | $6.67 |
| **Lambda — Auth** | 10K invocations | $0.00 |
| | 10K × 0.2s × 0.5 GB = 1K GB-sec | $0.01 |
| **Lambda — Cleanup** | ~10 invocations (batches of 10) | $0.00 |
| **Lambda — Doc Indexer** | 30 × 120s × 1 GB = 3,600 GB-sec | $0.05 |
| **DynamoDB reads** | ~3M RRUs (auth + cache + sessions + doc search) | $0.75 |
| **DynamoDB writes** | ~1.5M WRUs (sessions + cache writes + indexer) | $1.88 |
| **DynamoDB storage** | ~2 GB across all tables (cache, users, sessions, index) | $0.50 |
| **Cognito** | 100 MAUs (under 50K free tier) | $0.00 |
| **SSM Parameter Store** | Standard params, cached reads | $0.00 |
| **CloudWatch Logs** | ~2 GB ingestion (Read Lambda dominant) | $1.00 |
| | ~2 GB storage (90-day retention) | $0.06 |
| **CloudWatch Alarms** | 5 standard alarms × $0.10 | $0.50 |
| **X-Ray** | ~1M traces (under free tier + sampling) | $0.00 |
| **EventBridge** | 1 scheduled rule | $0.00 |
| **S3 static site** | ~50 MB storage | $0.00 |
| **Total (before free tier)** | | **~$15.16 / month** |

### Free Tier Impact

The always-free tier significantly reduces costs, especially for Lambda and DynamoDB:

| Free Tier Credit | Savings |
|-----------------|---------|
| Lambda: 1M requests free | −$0.20 |
| Lambda: 400K GB-seconds free | −$5.33 |
| DynamoDB: 25 RRU + 25 WRU capacity (always free) | −$0.50 (est.) |
| DynamoDB: 25 GB storage free | −$0.50 |
| CloudWatch Logs: 5 GB ingestion free | −$1.00 |
| CloudWatch: 10 alarms free | −$0.50 |
| **Total free tier savings** | **−$8.03** |

### Cost Summary

| Scenario | Monthly Cost | Annual Cost |
|----------|-------------|-------------|
| Test instance at rest | $0.00 | $0.00 |
| 1M requests (with always-free tier) | ~$7.13 | ~$85.56 |
| 1M requests (no free tier) | ~$15.16 | ~$181.92 |

### Cost Breakdown by Service (1M Requests, Before Free Tier)

```text
API Gateway     ████████████████████████  $3.54  (23%)
Lambda compute  ████████████████████████████████████████████  $6.93  (46%)
DynamoDB        █████████████████████  $3.13  (21%)
CloudWatch Logs ███████  $1.06  (7%)
CloudWatch Alarms ██  $0.50  (3%)
```

Lambda compute is the largest cost driver, followed by API Gateway and DynamoDB. The serverless architecture means costs scale linearly with traffic and drop to zero when idle.

### Cost Optimization Notes

- **API Gateway** is the single most expensive per-request component at $3.50/1M. Migrating to an HTTP API ($1.00/1M) would cut this cost by 71%, but HTTP APIs lack some REST API features used by this application (request validation, OpenAPI integration).
- **Lambda ARM (Graviton)** is already selected, saving 20% over x86 compute pricing.
- **DynamoDB on-demand** is cost-effective for unpredictable traffic. For sustained high-volume workloads, provisioned capacity with auto-scaling could reduce DynamoDB costs by 5–7x.
- **Cache-Data layer** reduces origin fetches to S3 and GitHub, keeping Lambda duration and DynamoDB reads lower than they would be without caching.
- **CloudWatch Logs** costs can be reduced by lowering log verbosity in production (already configured: INFO level in PROD vs DEBUG in TEST).
- **Cognito** is effectively free for this application's scale. The 50,000 MAU free tier far exceeds expected usage.
