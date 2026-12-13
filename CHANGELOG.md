# Changelog

All notable changes to the 63Klabs Atlantis MCP Server will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## v0.0.8 (unreleased)

- TODO

### Security

- **Static site (`src/static`): sign-in pages load one pinned, integrity-checked Cognito SDK** - The log in, register, forgot password, and profile pages loaded `amazon-cognito-identity-js` from jsDelivr with the version range `@6` and no integrity hash, so each new 6.x release ran on these pages without a deploy or review. They now load `6.3.22`, the same file `@6` served, with a Subresource Integrity hash, and the browser refuses any other file. Affects v0.0.3 through v0.0.7. No user or operator action is needed. [Spec: 0-0-8-pin-auth-page-cdn-script](.kiro/specs/0-0-8-pin-auth-page-cdn-script/)
  - The pages' submit buttons stay disabled until the SDK has loaded, and the page shows a message when it cannot load, so a form can no longer be sent without it.
  - New test `src/static/tests/external-scripts-pinned.jest.mjs` fails the PostDeploy build when a static page loads an external script or stylesheet from a host other than `cdn.jsdelivr.net`, or without an exact version, an integrity hash, and `crossorigin="anonymous"`.
  - New developer page `docs/developer/static-site-cdn-scripts.md` with the procedure for changing the pinned version.
- **`template.yml`: the Read role reads only the configured buckets** - The Read function's role could list, read, and read the tags of every S3 bucket (`arn:aws:s3:::*`). Its S3 permissions now cover only the buckets in `AtlantisS3Buckets`, or `63klabs` when the list is empty, with bucket actions on bucket ARNs and object reads on `bucket/*` ARNs. `AtlantisS3Buckets` now rejects an invalid bucket name at deploy time. Affects v0.0.1 through v0.0.7. Before you deploy, tag your buckets as described under Breaking Changes. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)

### Fixed
- **`buildspec.yml`: Build stage fails when a Lambda test or production audit fails** - In each Lambda function and layer, a failing test or a high-severity production `npm audit` finding did not fail the Build stage, because CodeBuild judges a multi-line command by its last command. The build now stops at the failing package, before anything deploys. Affects v0.0.6 through v0.0.7. Run each package's tests before you push. [Spec: 0-0-8-prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/)
  - `docs/developer/testing.md` was rewritten. It described scripts, paths, and an install location that no longer exist.

### Breaking Changes

- **read-function: the `atlantis-mcp:Allow=true` bucket tag is enforced** - The Read function serves a configured bucket only while it has the tag `atlantis-mcp:Allow` with the value `true`. Before, the check always passed. A bucket without the tag, or whose tags cannot be read, is skipped, so until you tag it the bucket is not read. Before you upgrade, tag every bucket in `AtlantisS3Buckets` (or `63klabs` if you use the default), keeping its existing tags, because `put-bucket-tagging` replaces them. A bucket in another account must grant `s3:GetBucketTagging` to your Read role in its bucket policy. Deployments in another account than `63klabs` receive no `63klabs` content until its bucket policy grants `s3:GetBucketTagging`. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)
  - On the `test` and `beta` stages, whose only configured bucket (`63klabs`) had no tag, `list_templates`, `list_starters`, and `list_agent_assets` each returned the error `-32603`.
  - **Known limits:** While any configured bucket is untagged, a list that also covers tagged buckets does not return the tagged buckets' items with `partialData: true`. A stage with no cached list gets no result (`null`), and that failure is cached for 1 hour, so it persists after the bucket is tagged until the entry expires. A stage with a cached list gets the previous result, extended by 1 hour on each failed refresh. Tag every configured bucket ([Brown-out results are dropped or held stale by the cache-data error path](https://github.com/63Klabs/atlantis-mcp/issues/26)). This was tested for the templates list only. Removing the tag from a bucket does not stop cached content at once: after a failed refresh the caller still receives the previous result, including the untagged bucket's items, with `partialData: false`, and its expiry moves 1 hour later each time. To cut a bucket off at once, remove it from `AtlantisS3Buckets` and deploy ([same issue](https://github.com/63Klabs/atlantis-mcp/issues/26)).
  - The tag and IAM documentation was corrected in `README.md`, `ARCHITECTURE.md`, `docs/admin-ops/deployment/`, and `docs/end-user/troubleshooting/README.md`.

### Changed

- **Lambda packages: 2-space indentation and a lint gate in the Build stage** - All 8 packages under `application-infrastructure/src/lambda/` now use 2-space indentation and pass `npm run lint` with no errors or warnings. The functions behave as before. The Build stage now runs `npm run lint` (`eslint . --max-warnings 0`) in every function and layer before its tests, and any lint error or warning fails the build. Run `npm run lint` in each package you change before pushing, and run `git config blame.ignoreRevsFile .git-blame-ignore-revs` so `git blame` skips the reindent commit. See [Code style and lint](docs/developer/code-style.md). [Spec: 0-0-8-lint-indent-and-code-style](.kiro/specs/0-0-8-lint-indent-and-code-style/)
  - `auth-function`: the two Cognito trigger log lines (`Post-Confirmation trigger error`, `Unhandled Cognito trigger source`) are now written through `DebugAndLog`, so their format changes. No metric filter matches them.
  - `doc-indexer`: no longer logs the SSM parameter path of the GitHub token on each token fetch.
  - New root `.editorconfig` for JavaScript files.
- **`buildspec-postdeploy.yml`, `tests/postdeploy`: the PostDeploy stage tests the post-deploy scripts before running them** - The PostDeploy stage now installs and runs the `application-infrastructure/tests/postdeploy` suites in `pre_build`, after the verifier's tests. A failing test fails the build before any post-deploy script runs, so the site is not published and `05-verify-deployment.sh` does not run for that deployment. The suites now run the real scripts against fixtures with stub `aws` and `pandoc` commands, instead of copies of their logic. To run them, use `npm ci --include=dev` and then `npm test` in `application-infrastructure/tests/postdeploy`, on Linux. [Spec: 0-0-8-revive-postdeploy-tests](.kiro/specs/0-0-8-revive-postdeploy-tests/)
- **All 12 packages: test, lint, and audit coverage in the pipeline** - Every package now lints, tests, and audits in a pipeline stage, and Dependabot watches all of them. See [Testing](docs/developer/testing.md). [Spec: 0-0-8-prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/)
  - `buildspec.yml`, `buildspec-postdeploy.yml`: all 12 packages run `npm audit --include=dev`, which fails the build on a critical advisory and warns on a high one.
  - `src/static`, `postdeploy-scripts`, `tests/postdeploy-verify`, `tests/postdeploy`, `tests/repo-checks`: linted with `--max-warnings 0`; the test packages and `src/static` install with `npm ci --ignore-scripts`.
  - `buildspec.yml`: the Build stage runs the Python unit tests in `build-scripts` and the repository checks, including a guard test that fails when a package or test file is left out of the pipeline.
  - `tests/kiro-skills` is renamed `tests/repo-checks`.
  - Lambda functions and layers: Jest also discovers `*.jest.mjs` test files.
  - `.github/dependabot.yml`: one npm entry for the 12 package directories and a GitHub Actions entry. It takes effect when `main` is pushed to GitHub.
  - `prepare-release` skill: reports newer releases and advisories for the pinned Redoc and Cognito SDK scripts.
- **read-function: `atlantis-mcp:IndexPriority` orders namespaces** - The optional tag now orders a bucket's namespaces: listed namespaces are searched first, in tag order, and the others follow. It filters nothing. On a bucket that already has the tag, `get_template` and `list_templates` (and the starter tools) can return a different template or starter when two namespaces hold one with the same name. [Spec: 0-0-8-check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/)

## v0.0.7 (2026-11-12)

### Breaking Changes
- **Auth function: "User not found" is now HTTP 422, and unmatched routes are now HTTP 400** [Spec: 0-0-7-get-on-mcp-v1-returns-html-landing-page-200](../.kiro/specs/0-0-7-get-on-mcp-v1-returns-html-landing-page-200/) - `GET /mcp/auth/profile`, `POST /mcp/auth/key/regenerate`, and `POST /mcp/auth/voucher/redeem` answer `422` instead of `404` when the token is valid but the account has no user record. CloudFront rewrites every 403 and 404 to the site's landing page with HTTP 200, so a 404 never reached the page as a 404
  - The Auth function's response for a request that matches none of its routes is `400` instead of `404`
  - An unknown path, or an unsupported method on a path other than `/mcp/v1`, at the raw `execute-api` URL is `400` with a JSON message instead of API Gateway's `403 Missing Authentication Token`
- **Origin protection: a request to the raw `execute-api` URL without the origin secret is refused with HTTP 401, once a stage turns it on** [Spec: 0-0-7-rate-limit-client-ip-spoofing](../.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/) - When the template parameter `ApiIsBehindCloudFront` is `true`, the Read and Auth functions answer `401` to any request that does not carry the origin secret in `X-Atlantis-Origin-Secret`, such as a request sent straight to the `execute-api` URL. The CloudFront domain keeps working
  - `ApiIsBehindCloudFront` is `false` by default, so nothing changes for any stage until an operator turns it on, stage by stage, after that stage's network stack sends the secret

### Added
- **Tool Discovery Enhancement** [Spec: 0-0-7-tool-discovery-enhancement](../.kiro/specs/0-0-7-tool-discovery-enhancement/) — Makes the server the first place an AI agent looks for Atlantis platform resources, and makes `@63klabs/cache-data` reachable by the queries an agent would naturally write despite its name not containing "atlantis"
  - `search_documentation`: new optional `repository`, `repositoryType`, and `namespace` filters, in addition to the existing `type`/`subType`/`ghusers` filters; a filter matching nothing returns a successful empty result rather than an error, and all filters participate in the search cache key
  - `search_documentation`: new additive `indexedRepositories` response field, present on every call including zero-result ones, listing every indexed repository (name, owner, repository type, namespace, section count, ref) independent of what the query matched — distinct from the existing results-scoped `availableFilters` block, which gains a `repository` facet alongside its existing `type`/`subType` facets
  - `indexedRepositories` degrades through a `full`/`compact`/`count` ladder against a configurable byte budget (`MCP_CORPUS_MANIFEST_MAX_BYTES`, default 4096) and is always degraded or omitted before it could cause the caller's requested search results to be truncated
  - New shared `search-common` Lambda Layer providing one normalization implementation (hyphenated-identifier splitting, suffix reduction, a shared stop-word set and minimum token length) to both the read-function and doc-indexer, replacing five previously-independent and divergent tokenizer copies; repairs a pre-existing bug where two-character tokens (`s3`, `v2`, `ec2`) were written to the index but never reachable by a keyword-path query
  - New `config/tool-metadata.js` Tool Metadata Registry declaring per-tool title, behavioral annotations (`readOnlyHint: true`, `openWorldHint: false` for every tool), category, trigger keywords, related tools, when-to-use/when-not-to-use guidance, and usage examples; fans out through a new single merge helper, `utils/tool-catalog.js`, now the only place the tool manifest, extended descriptions, and registry metadata are combined (both `tools/list` and `list_tools` call it, eliminating two previously-independent merges)
  - Published and enforced tool input schemas are now derived from one authoritative definition, disclosing previously-enforced-but-unpublished constraints (`minLength`/`maxLength`, the tool-name path-separator restriction, `additionalProperties: false`, and `list_templates`'s `namespace` property)
  - Rewritten extended tool descriptions follow a consistent trigger-first shape naming concrete identifiers (`cache-data`, `CacheableDataAccess`, `samconfig`, `buildspec.yml`) and at least one failure mode per tool; `search_documentation`'s description now explicitly names `cache-data` as in-scope; corrected a `stadards` typo in `list_starters`
  - Doc Indexer: repository classification now resolves three distinguishable states (`resolved`, `absent`, `fetch-failed`) instead of collapsing the latter two together, and file exclusions are applied per repository type rather than one global set — a `package` repository's `CHANGELOG.md` is now indexed (version/migration questions depend on it), an `absent` classification excludes nothing, and a transient `fetch-failed` carries forward the repository's prior resolved classification rather than defaulting to "exclude nothing"
  - Keyword-path relevance ranking gains repository-name and file-path match signals plus a repository-type weighting multiplier, so an authoritative repository (e.g. `cache-data` for a `cache-data` question) is not outranked by an incidental mention elsewhere
  - Semantic/semantic-assisted retrieval gains the same `repository`/`repositoryType`/`namespace` filters once the vector store is rebuilt with the new metadata; until then, a filtered semantic request falls back to the keyword path rather than returning results that contradict the filter
  - New server-level MCP `instructions` content (`config/server-instructions.js`), authored once and served from a single source, stating the server's scope (naming the Atlantis platform and `@63klabs/cache-data` explicitly), a precedence directive to query this server before web search or training recall, and a one-line summary of the indexed corpus
  - Canonical `AGENTS.md` content published through the existing `agents-md` agent-asset type; a new generic `atlantis-platform-resources` skill; several manual-inclusion procedural steering documents converted to `automate-*` skills; the `skills` agent-asset type is now enabled now that skill content exists for it
  - New structured discovery observability log events (`discovery_search`, `discovery_tool_call`, `discovery_manifest_degraded`) and a zero-result CloudWatch metric filter under a new `Discovery` namespace, so discovery effectiveness is measurable going forward
  - Documents that code search over raw repository source is out of scope — the indexed corpus is extracted sections (headings, functions, parameters), not full file-text search
- **MCP Protocol Dual-Era Support** [Spec: 0-0-7-mcp-protocol-dual-era](../.kiro/specs/0-0-7-mcp-protocol-dual-era/) — Serves both the legacy handshake-based MCP revisions (`2024-11-05`, `2025-11-25`) and the modern stateless revision (`2026-07-28`) from the same `POST /mcp/v1` endpoint, with real per-request version negotiation. No session state is introduced; the era is chosen per request from the method and the declared protocol revision
  - New `server/discover` method returning `supportedVersions`, `capabilities`, and `instructions` for modern clients that no longer send `initialize`. It is answerable without authentication or any prior request, and is never rejected for an unlisted declared revision
  - New error code `-32022` Unsupported protocol version, with the revision the client declared (`requested`) and the supported revisions (`supported`) in `error.data`; new error code `-32020` Header mismatch for a modern request whose `Mcp-Method` or `Mcp-Name` header disagrees with the body. Existing `-32700`/`-32600`/`-32601`/`-32602`/`-32603` codes are unchanged
  - Modern-era `tools/list` returns a cacheable result carrying `ttlMs` (10 minutes, advisory to the client) and `cacheScope: "public"`; modern `tools/list`, `tools/call`, and `server/discover` results carry `resultType: "complete"` and the server identity under `_meta["io.modelcontextprotocol/serverInfo"]`. Legacy results carry none of these fields
  - Era resolution reads the declared revision from the `MCP-Protocol-Version` header or from `params._meta["io.modelcontextprotocol/protocolVersion"]` (a top-level `_meta` is also accepted); the header wins when both are present, and a blank value counts as not declared. A request that declares nothing is treated as legacy
  - Revision lists, server name, capabilities, and `instructions` each have a single definition, assembled by `getCapabilities()` and read by both eras, with tests that fail on a duplicate; a revision is advertised only once every field it requires is implemented
  - Build-time `config/release-version.js`, generated from the first version header in `CHANGELOG.md` by `build-scripts/write_release_version.py`, so the reported server version is the deployed release
  - New documentation: [MCP protocol sources of truth](docs/developer/mcp-protocol-sources.md), [CORS and response headers](docs/admin-ops/cors-and-response-headers.md), [supported protocol revisions](docs/end-user/supported-protocol-revisions.md), and an `ARCHITECTURE.md` section on dual-era support. `Mcp-Param-*` / `x-mcp-header` support is not implemented
- **Post-Deploy Smoke Verification** [Spec: 0-0-7-postdeploy-smoke-verification](../.kiro/specs/0-0-7-postdeploy-smoke-verification/) - Every deployment now verifies itself. A new last post-deploy script, `05-verify-deployment.sh`, sends about 25 read-only requests to the stage that was just deployed, and fails the build, which blocks promotion, when the live server is not the release that was built or no longer speaks both MCP protocol eras
  - 48 sub-checks, 38 core and 10 advisory. Core checks fail the build: `server/discover`, the deployed release version, legacy `initialize` negotiation, the `-32022` and `-32020` errors, the `tools/list` and `tools/call` envelopes per revision, and the CORS preflight. Advisory checks only warn: `list_templates`, the `401` for an invalid key, the stored verification key, and, on stages with a custom domain, the same headers through CloudFront
  - A run that gets HTTP `429` on a core check is `inconclusive` and fails the build. The log gives the reset time and the command to retry the stage. Nothing waits or retries inside CodeBuild
  - Results go to the PostDeploy build log, a JSON report, and one `VERIFY_REPORT` line per run, searchable with CloudWatch Logs Insights (new "Post-Deploy Verification Runs" entry in `docs/admin-ops/cloudwatch-insights-queries.json`)
  - Two new SSM parameters, created by the main build: `Mcp_PostDeployTestVerifyApiKey` (`BLANK` until a private-tier key is stored; verification runs without it) and `Mcp_PostDeployTestVerifySkip` (`false`; set it to `true` to skip verification on one stage). Each verification run renews the key's account, so a stage deployed at least once every 120 days keeps it ([#5](https://github.com/63Klabs/atlantis-mcp/issues/5))
  - Runs locally against any stage with `node application-infrastructure/postdeploy-scripts/verify-deployment.js`
  - New test package `application-infrastructure/tests/postdeploy-verify`, run with a fake MCP server. The one existing assertion in `tests/postdeploy/unit/buildspec-structure.test.js` that expected four post-deploy scripts now expects five, in order, ending with `05-verify-deployment.sh`
  - New documentation: [post-deploy verification for developers](docs/developer/post-deploy-verification.md) and [for operators](docs/admin-ops/post-deploy-verification.md), with updates to `ARCHITECTURE.md` and `DEPLOYMENT.md`
- **API origin protection (Part B)** [Spec: 0-0-7-rate-limit-client-ip-spoofing](../.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/) - Lets a stage refuse requests that skip its CloudFront distribution. It is off by default (`ApiIsBehindCloudFront` is `false`) and is turned on per stage
  - `OriginSecret`: a Secrets Manager secret named `Prefix-ProjectId-StageId-OriginSecret`, created in every stage whatever the flag is. Its value is a generated 48-character string (plain, not JSON) and is never an output of the stack
  - New template parameter `ApiIsBehindCloudFront` (`true` or `false`, default `false`). Only when it is `true` do the Read and Auth functions receive `CACHE_DATA_INGRESS_SECRET_NAME` (the secret's ARN) and may call `secretsmanager:GetSecretValue`, on that one secret only. With `false`, they get neither and every request is handled as before
  - The guard, `utils/ingress-guard.js` (one identical copy in each function), answers a request that `@63klabs/cache-data` does not verify (`isIngressVerified()`) with HTTP `401`, `Cache-Control: no-store`, and the body `Requests must use the service endpoint.` as a JSON `message`. It runs before authentication, the rate limiter, and the router, so an unverified request reads no Users record and writes no rate-limit counter. The application never reads the header or compares the secret itself. A secret that cannot be read makes the request unverified. The status is `401` and not `403` or `404` because the distribution rewrites those two to the landing page with HTTP `200`
  - In the Auth function the guard applies to API Gateway requests only. Cognito trigger events are never refused. The `405` answer for a `GET` to `/mcp/v1` and the CORS preflight are answered by API Gateway and are unaffected
  - New metric filter `IngressUnverifiedMetricFilter` (only when the flag is `true`): counts the `INGRESS_UNVERIFIED` line on the Read function's log group as `UnverifiedRequestCount` in the `${Prefix}-${ProjectId}/Ingress` namespace. There is no alarm, and the Auth function's lines are not counted
  - The post-deploy verifier gains core sub-check `O1.1` and the variables `MCP_ORIGIN_PROTECTION` and `MCP_ORIGIN_SECRET`. `05-verify-deployment.sh` reads the stack's `ApiIsBehindCloudFront` parameter. With `true`, it reads the secret, the verifier sends it to the raw target only, and `O1.1` expects a request without it to get `401` and a JSON body. With `false`, `O1.1` is skipped and the run is not made `inconclusive` by that skip. If the secret cannot be read, the run ends `error`
  - Needs the Atlantis network template v0.2.0 (`ApiOriginProtection=true`), which makes the distribution send the secret, and `secretsmanager:GetSecretValue` on the stage's secret for the PostDeploy role, granted through `PostDeploySvcRoleIncludeManagedPolicyArns`
  - Rollout for each stage (`test`, then `beta`, then `main`): (1) deploy the application with the flag `false`; (2) deploy the stage's network stack with `ApiOriginProtection=true`; (3) set the flag `true` and deploy the application. Roll back in the reverse order
  - Rotating the secret with cache-data: store the new value with `put-secret-value`, wait about 65 minutes (the 3600-second refresh plus up to 300 seconds) before changing `ApiOriginSecretRevision` on the network stack, then remove the `AWSPREVIOUS` label. This adds a wait that the network template's own rotation steps do not have
  - New documentation: [ingress and client address](docs/admin-ops/ingress-and-client-address.md#origin-protection) (secret, rollout, rollback, rotation, metric), updates to [client address](docs/developer/client-address.md#the-origin-guard), both post-deploy verification pages, [CloudFormation parameters](docs/admin-ops/deployment/cloudformation-parameters.md#apiisbehindcloudfront), `ARCHITECTURE.md`, and `DEPLOYMENT.md`
- **Schema conformance tests and release preparation** [Spec: 0-0-7-schema-validation-of-modern-results](../.kiro/specs/0-0-7-schema-validation-of-modern-results/) - Every response shape the server emits is now checked against pinned copies of the published MCP schemas (`2024-11-05`, `2025-11-25`, `2026-07-28`), in the Build stage
  - Each check runs twice: against the published schema, and against a strict overlay that rejects property names the schema does not declare, so a misspelled optional field fails
  - The fake server used by the post-deploy verifier's tests is checked against the same schemas
  - `build-scripts/refresh_mcp_schemas.py` and the `update-mcp-schemas` skill report and apply upstream schema changes
  - The `prepare-release` skill, started by a Kiro hook when the top `CHANGELOG.md` version is dated on `dev`, applies package, layer, and schema updates and checks that the prepare pass carries nothing else
  - `.github/workflows/release-gate.yml` returns a published GitHub release to draft when a vendored schema has drifted semantically from upstream
  - New documentation: [release process](docs/developer/release-process.md), and a schema section in [MCP protocol sources of truth](docs/developer/mcp-protocol-sources.md)
- **`tier-common` Lambda Layer** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - One rule for reading a user record's `tierExpiresAt`, used by both the Read and Auth functions so API limits and the profile page cannot disagree
  - Valid end dates are ISO 8601 UTC timestamps such as `2026-12-31T00:00:00Z`. A value that does not parse gives the user `registered` limits and logs `TIER_EXPIRY_MALFORMED`
  - The Read function now attaches five layers, the Lambda maximum, so adding another layer to it means merging code into an existing one
  - New log events: `TIER_LAPSE_DOWNGRADE` (a lapsed tier was written back; logs the tier it was and the tier it became) and `TIER_EXPIRY_MALFORMED` (an end date that does not parse; logs the tier and a truncated value). Neither logs the email, key, or Cognito sub
  - New optional Users table attributes `fallbackTier` and `fallbackExpiresAt`, the lower tier a higher voucher replaced. They are removed when the tier lapses or is restored

### Changed
- **MCP Protocol Dual-Era Support: `initialize`** [Spec: 0-0-7-mcp-protocol-dual-era](../.kiro/specs/0-0-7-mcp-protocol-dual-era/) — The legacy `InitializeResult` now carries the server-level `instructions` string and echoes a supported requested revision instead of always answering `2024-11-05`
  - A requested revision the server does not list is answered with the highest listed legacy revision that is not newer than the one requested (or `2025-11-25` when it is newer than all of them), rather than rejecting the handshake, so a legacy client on an in-between revision still connects
- **MCP Protocol Dual-Era Support: unlisted declared revision (behavior change)** — A request that declares an unlisted revision in the `MCP-Protocol-Version` header or in `_meta` now receives `-32022` on every method except `server/discover`. Previously the server ignored these values. A client that sends a revision header the server does not list will now need to send one of `2024-11-05`, `2025-11-25`, or `2026-07-28`; the `-32022` response lists them
- **MCP Protocol Dual-Era Support: `tools/list`** — `Tool.title` and `Tool.annotations` are now emitted when the request declares revision `2025-11-25` or `2026-07-28`; requests that declare no revision, or `2024-11-05`, receive the baseline fields only. Previously the revision was never passed to the tool catalog, so these fields were not emitted on any revision
- **Template: template.yml** — API Gateway CORS `AllowHeaders` extended with `Mcp-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` so browser-hosted modern clients pass the CORS preflight. Purely additive; `AllowMethods`, `AllowOrigin`, and `MaxAge` are unchanged
- **Router response headers** — `Access-Control-Allow-Methods` and `Access-Control-Allow-Headers` are no longer declared by the JSON-RPC router. They were never emitted by the Lambda (stripped in `routes/index.js` and not produced by `Response.finalize()`); API Gateway owns them. No change on the wire
- **API Gateway invokes the Read function's live alias** [Spec: 0-0-7-api-gateway-live-alias](../.kiro/specs/0-0-7-api-gateway-live-alias/) - PROD stages (`beta`, `prod`) now deploy the Read function gradually to API callers
  - During a shift (about 30 minutes by default, `FunctionGradualDeploymentType`) two versions answer API requests, so shared cache entries and table data must stay compatible with both. Set `FunctionGradualDeploymentType=AllAtOnce` for an urgent fix
  - `ReadLambdaPermissionLive` is removed; SAM's generated permission for the `McpV1Post` event already allows API Gateway to invoke the alias. `ReadLambdaPermission` (the unqualified function) is unused and scheduled for removal in v0.0.8
  - New test `read-function/tests/unit/architecture/openapi-integration-targets.test.js`, updated `openapi-spec-sync.md` guidance, and a new developer page, [gradual deployment](docs/developer/gradual-deployment.md)
  - Observed on `beta` and `prod`: the first (migration) deploy of the alias integration took about 28 minutes and was not gradually protected, because CloudFormation waits for the whole CodeDeploy shift before it updates the REST API and the API called the unqualified ARN until then. Later PROD deploys take about 28 minutes in the Deploy stage and are protected. After a rolled-back deploy, start a new pipeline execution; the Deploy stage cannot be retried
- **Lapsed tiers are written back as `registered`** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - On a user's first API request after their tier end date, the record is set to `registered`, `tierExpiresAt` is cleared, and `ttl` is set 120 days ahead. This reverses the v0.0.3 design, which never rewrote `tierExpiresAt`
  - A tier that a higher voucher replaced is restored instead, if it still applies
  - Voucher users are now renewed by use while their tier is active, as private and paid users with no end date already were
  - The Cognito `custom:tier` attribute is not updated at a lapse and can be stale. It is only a display hint; the profile page and API limits read the tier held in the Users table
  - Admin docs updated: [user management](docs/admin-ops/user-management.md) (tier end dates, the fallback attributes, and `REMOVE fallbackTier, fallbackExpiresAt` in the commands that set a tier by hand) and [voucher management](docs/admin-ops/voucher-management.md)
- **Voucher redemption never lowers a tier or shortens an end date (behavior change)** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - A higher tier applies, the same tier with an end date extends to the later of the two dates, and anything else is rejected with HTTP 400. A rejected redemption does not use up the voucher
  - A voucher that applies over a higher paid or private tier the user already held remembers that tier, so the user returns to it when the promotion ends if it still applies, otherwise to `registered`
  - A same-tier voucher for an account with no end date is rejected, so it can no longer replace a permanent tier with a temporary one
  - If the user record changes while a voucher is being applied, the response is HTTP 409 and the voucher is not used up. Retry the redemption. `POST /mcp/auth/voucher/redeem` documents 404 and 409 in the OpenAPI spec
  - Key regeneration carries the remembered tier to the new key record
  - The profile page shows the tier from the profile endpoint (the Users table). The Cognito `custom:tier` attribute is used only when that endpoint cannot be reached
- **Template: template.yml** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - Adds the `TierCommonLayer` and attaches it to the Read and Auth functions. The Read function's Users table access is changed as described under Security
- **Regional API endpoint and client address** [Spec: 0-0-7-rate-limit-client-ip-spoofing](../.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/) - `WebApi` is now a Regional endpoint (`EndpointConfiguration: REGIONAL`; it was edge-optimized) and `CACHE_DATA_TRUSTED_PROXY_HOPS` is `0` on the Read and Auth functions. The two settings change together, and an architecture test fails if only one of them does. The client address is now API Gateway's `sourceIp`, which on a Regional API is the viewer's address, so clients behind the Atlantis CloudFront distribution now get their own rate-limit buckets instead of sharing one per edge location. The `execute-api` hostname is unchanged. Callers far from the Region no longer enter at a nearer AWS-managed edge; the CloudFront distribution is the supported entry point
  - IPv6 clients are limited by their /64 prefix, and an IPv4-mapped IPv6 address is limited as its IPv4 address. An IPv6 client gets one fresh allowance when this ships
  - A request with no usable client address and no API key is refused with HTTP 429
  - `resolveAuth(event, clientAddress)` now takes the client address from the handler. The Read function no longer reads any forwarding header
  - In PROD stages (`beta`, `prod`) the Read function's gradual shift finishes before CloudFormation updates the REST API, so for about the length of the shift (30 minutes by default) clients still enter through the edge-optimized API and share per-edge buckets
  - `Template: template.yml` - `EndpointConfiguration` on `WebApi` and `CACHE_DATA_TRUSTED_PROXY_HOPS` on the Read and Auth functions
  - Documentation: new [Ingress and client address](docs/admin-ops/ingress-and-client-address.md) (operators) and [Client address](docs/developer/client-address.md) (developers). The CloudFormation parameters page no longer lists a `PublicRateLimit` parameter: `MCP_PUBLIC_RATE_LIMIT` (default 50) is a Read function setting, not a CloudFormation parameter, and API Gateway does not enforce it

### Fixed
- **Server version reported to clients** — `serverInfo.version` was a stale, independently maintained value (`0.0.1`, later the Lambda `package.json` version) and could not match the deployed release; it is now the release version from `CHANGELOG.md`, identical on both eras
- **Gradual deployment did not apply to API traffic** [Spec: 0-0-7-api-gateway-live-alias](../.kiro/specs/0-0-7-api-gateway-live-alias/) - The `/mcp/v1` integration invoked the Read function's unqualified ARN (`$LATEST`), so API callers received new code as soon as CloudFormation updated the function while CodeDeploy shifted an alias that nothing called. The integration now targets the `live` alias, so the traffic shift and the `ReadLambdaErrorsAlarm` rollback protect API callers
- **`tools/list` returned a `cacheScope` the specification does not allow, so Kiro could not connect** [Spec: 0-0-7-tools-list-returns-cachescope-server-which-kiro](../.kiro/specs/0-0-7-tools-list-returns-cachescope-server-which-kiro/) ([#7](https://github.com/63Klabs/atlantis-mcp/issues/7)) - The modern-era (`2026-07-28`) `tools/list` result carried `cacheScope: "server"`; the specification allows only `"public"` or `"private"`, so clients that validate results rejected it and failed to connect. It now returns `"public"`, because the tool list is identical for every caller
  - `server/discover` now also carries the `ttlMs` (10 minutes) and `cacheScope` (`"public"`) that its schema requires
  - The scope and its allowed set are code constants (`TOOLS_LIST_CACHE_SCOPE`, `CACHE_SCOPES`) in `utils/mcp-protocol.js`, not a setting. If the tool list is ever filtered per tier, the scope must become `"private"`
  - The post-deploy verifier now requires `cacheScope` to be `public` or `private` on `tools/list` and `server/discover`, and `ttlMs` to be a non-negative integer on `server/discover`, so a wrong value fails the PostDeploy stage. The sub-check IDs and counts are unchanged
  - Legacy-era results (`2024-11-05`, `2025-11-25`, no declared revision) are unchanged
- **`-32022` and `-32020` did not follow the published schema** [Spec: 0-0-7-schema-validation-of-modern-results](../.kiro/specs/0-0-7-schema-validation-of-modern-results/) - The `-32022` error carried `declaredRevision` and `supportedVersions`; the 2026-07-28 schema requires `requested` and `supported`, so a client following it could not read the revisions to retry with. Both `-32022` and `-32020` were returned with HTTP 200; the specification requires `400 Bad Request`
  - `-32022` now carries `requested` and `supported`, and both errors return HTTP 400. Every other error still returns HTTP 200
  - An error for a request whose `id` could not be read (a parse error, for example) no longer carries `id: null`, which no MCP schema accepts; it carries no `id`, as the 2025-11-25 and 2026-07-28 schemas allow. A request whose `id` is not a string or an integer now gets `-32600` instead of a result with `id: null`. The 401 invalid-key body also drops `id: null`
  - Notifications (a message with no `id`, such as `notifications/initialized`) now get HTTP 202 with no body, as the Streamable HTTP transport requires, instead of `-32601`
  - The post-deploy verifier's P3, P4, and X2 checks now require the new keys and HTTP 400. Sub-check IDs and counts are unchanged
- **Active private and paid accounts were deleted after 120 days** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) ([#5](https://github.com/63Klabs/atlantis-mcp/issues/5)) - Use now renews the record of any tier with no end date, by the existing rule (fewer than 90 days left, set to 120 days ahead). Before, only free `registered` users were renewed
  - A renewal can no longer recreate a record that key regeneration has deleted, so a regenerated-away key stays revoked
  - Records with a tier end date (voucher users) are renewed once the lapsed-tier fix ships
- **Lapsed voucher tiers were never downgraded** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - `tierExpiresAt` is an ISO 8601 string, and the Read function compared it with epoch seconds, so a lapsed voucher tier kept its limits. The Read function and the profile now use the same rule
  - A value that does not parse now gives `registered` limits instead of keeping the stored tier
  - Documentation that described `tierExpiresAt` as Unix epoch seconds is corrected
- **API reference page was blank** [Spec: 0-0-7-api-reference-page-is-blank-for-published](../.kiro/specs/0-0-7-api-reference-page-is-blank-for-published/) ([#6](https://github.com/63Klabs/atlantis-mcp/issues/6)) - The page at `/docs/api/` loaded Redoc from the `latest` path of its CDN. When Redoc 3 became `latest`, the page was left loading an ES module with a classic script tag. The browser rejected it and the page showed only the breadcrumb and footer on test, beta, and prod. The page now loads the exact release `v2.5.4` with a Subresource Integrity hash, so a CDN change can no longer alter it
  - If the script cannot load (blocked, offline, or failing the integrity check), the page shows a message with a link to `/docs/api/openapi.json`, and a `<noscript>` note covers browsers without JavaScript
  - The generator escapes the embedded spec and the page title, so text such as `</script>` in an API description can no longer end the script early
  - New test `application-infrastructure/tests/postdeploy-verify/docs-page-tests.jest.mjs` checks the pinned URL, the integrity attribute, the escaping, and the fallback on every PostDeploy build
  - New developer page, [API reference page](docs/developer/api-reference-page.md), with the procedure for changing the pinned version
  - Redoc stays on the 2.x line; a move to Redoc 3 is a later change
- **A `GET` to `/mcp/v1` returned the HTML landing page with HTTP 200, so Kiro could not connect** [Spec: 0-0-7-get-on-mcp-v1-returns-html-landing-page-200](../.kiro/specs/0-0-7-get-on-mcp-v1-returns-html-landing-page-200/) ([#8](https://github.com/63Klabs/atlantis-mcp/issues/8)) - A `GET` to `/mcp/v1` returned the site's HTML landing page with HTTP 200, and Kiro failed to connect with `Unexpected token '<'`. Every method other than `POST` and `OPTIONS` now gets `405` with `Allow: POST` and a JSON body from an API Gateway mock, with no Lambda invocation, no key check, and no rate-limit write
  - The notification `202` now has no body and no `max-age=3600` cache header; cache-data's `Response` ignored a falsy body
  - A request to an unknown route now gets a JSON `400`
  - Two new post-deploy verifier sub-checks, `M1.1` (core) and `X2.5` (advisory), for 47 in total (37 core, 10 advisory)
  - `Template: template-openapi-spec.yml` - adds the catch-all mock for `/mcp/v1` and the gateway-response override for unknown routes

### Security
- **The Read function's Users table access is narrowed** [Spec: 0-0-7-lapsed-tier-downgrade](../.kiro/specs/0-0-7-lapsed-tier-downgrade/) - `UsersTableAuthRead` allows `GetItem` only on user records (`KEY#*`) and only for the seven attributes auth uses; `UsersTableAuthUpdate` allows `UpdateItem` only on user records and only for `tier`, `tierExpiresAt`, `ttl`, `fallbackTier`, and `fallbackExpiresAt`, with no item values returned. Before, the function could read and update any item and attribute in the table, including vouchers
- **Dependabot alerts for `minimatch` and `deepmerge` in dev tooling** [Spec: 0-0-7-dependabot-minimatch-deepmerge](../.kiro/specs/0-0-7-dependabot-minimatch-deepmerge/) - Clears 11 of 22 open alerts and records the reason for the other 11. All 22 were on development dependencies (the jest and eslint toolchain), so no deployed Lambda, layer, or page was affected
  - `minimatch` ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), denial of service through `globParts` amplification) is now `11.0.5` in all 11 projects with a lockfile. The parents (`eslint`, `@eslint/config-array`, `glob`, `test-exclude`) still declare `minimatch` 9.x or 10.x, so the fix is an `overrides` entry, `"minimatch": "^11.0.1"`, in each `package.json`. Test results and lint counts are the same before and after. The 11 alerts close when this reaches `main` on GitHub
  - `deepmerge` ([GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4), prototype poisoning in `mergeObject()`) has no patched release; `4.3.1` is the latest and `jest-config` requires it. The 11 alerts were dismissed on GitHub as a tolerable risk, because the only caller is `jest-config` merging maintainer-written configuration. GitHub does not reopen a dismissed alert, so check `deepmerge` at each release
  - The overrides and the conditions for removing them are listed in [Dev-tool overrides](docs/developer/release-process.md#dev-tool-overrides)
- **Clients could choose their public rate-limit bucket** [Spec: 0-0-7-rate-limit-client-ip-spoofing](../.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/) - Requests without an API key are limited per client address, and the Read function took that address from the first `X-Forwarded-For` entry, which the client writes. A keyless client could therefore choose its own bucket. Affected: v0.0.1 through v0.0.6. Fixed in v0.0.7: the bucket now comes from API Gateway's `sourceIp` through cache-data's `getClientIp()`, IPv6 clients are bucketed by /64, and a request with no usable address is refused with HTTP 429
  - Requests with an API key are limited by the account and were not affected

### Dependencies
- Dev-only: `minimatch` 10.2.6 and 9.0.9 to 11.0.5 in all 11 projects with a lockfile, through an `overrides` entry. This removes the nested `minimatch@9.0.9`, `brace-expansion`, and `balanced-match` and adds `@isaacs/nonrecursive-glob-match`. `babel-plugin-istanbul` moved from 8.0.0 to 8.0.2 in 7 of the projects when the lockfiles were re-resolved. No production dependency changed
- **`@63klabs/cache-data`** [Spec: 0-0-7-rate-limit-client-ip-spoofing](../.kiro/specs/0-0-7-rate-limit-client-ip-spoofing/) - The Read and Auth functions require `^1.4.1` from the npm registry. This release supplies the client-address handling (`getClientIp()`) and the ingress verification (`isIngressVerified()`) that the client-address fix and origin protection rely on

## v0.0.6 (2026-09-02)

Big enhancements:

- AI assisted documentation search
- Access to Agent Asset Tools (such as steering documents)

> Learn more about the AI-assisted documentation search below. Note, this is currently enabled by default for a limited time. It will be disabled by default when moving to v0.1.0. It is also currently enabled only for users of the paid or private tier.

### Added
- **Password Reset and Change Password** [Spec: 0-0-6-password-reset](../.kiro/specs/0-0-6-password-reset/) — Self-service password management for registered users
  - Self-service **forgot password** flow at `/forgot-password/` — request a reset code via email, enter the code and a new password, confirm the reset. Includes spam-folder advisory, resend cooldown (3 attempts, 30s initial delay, 30s cooldown), and an unconfirmed-account redirect to the registration verify flow
  - Authenticated **change password** section on `/profile/` — change the current password without email delivery; session stays valid after a successful change
  - `forgot-password/` page added to the static site
- **Agent Asset Tools** [Spec: 0-0-6-agent-asset-tools](../.kiro/specs/0-0-6-agent-asset-tools/) — New registry-driven MCP tools (`list_agent_assets`, `get_agent_asset`, `list_agent_asset_types`, `get_agent_asset_chunk`) that serve example Kiro agent assets — steering documents, hooks, and AGENTS.md files — from the existing S3 buckets and namespaces already used for templates and starters, under a new `{namespace}/utilities/v2/agent_assets/{type}/` prefix; no new AWS infrastructure or bucket tags required
  - Single-registry design (`config/agent-asset-types.js`): adding a new asset type, or enabling the shipped-but-disabled `skills` type, requires only a new/edited registry entry — no changes to the generic controller, service, or S3 data-access logic
  - Content-identity metadata (`size`, `etag`, and `sha256` for `get_agent_asset`) lets a caller detect a changed asset without re-downloading its content
  - Stricter-than-templates input validation: an `s3Buckets` filter naming an unconfigured bucket, or an unknown/disabled `assetType`, is rejected before any S3 read (rather than silently filtered)
  - Size-aware `get_agent_asset` response (mirroring `get_template`): large assets return a truncated summary with `get_agent_asset_chunk` used to retrieve the full content incrementally
  - Two new cache-data connections (`s3-agent-assets`, `agent-asset-chunks`) with brown-out support (a failed or inaccessible bucket is skipped, logged, and reported in the response rather than failing the whole request)
- **Bedrock-Assisted Documentation Semantic Search** [Spec: 0-0-6-bedrock-documentation-semantic-search](../.kiro/specs/0-0-6-bedrock-documentation-semantic-search/) — Optional Amazon Bedrock semantic retrieval for the `search_documentation` MCP tool. Defaults OFF (`EnableDocAi=false`); when disabled the tool behaves byte-for-byte as the existing keyword search and no AI resources are created or billed
  - New `doc-ai-common` Lambda Layer shared by the read-function and doc-indexer: an EmbeddingProvider (Bedrock Titan Text Embeddings V2), a VectorStore abstraction with `dynamodb` and `s3-vectors` backends selected via a factory, tier-gated retrieval strategies (`keyword` / `semantic` / `semantic-assisted`) with automatic keyword fallback on any error, and an AssistProvider (Bedrock Nova Micro) that only re-ranks the top candidates and never synthesizes prose
  - Tier gating (`public` < `registered` < `paid` < `private`, default minimum `paid`) with three retrieval modes selectable through configuration; below-tier and disabled requests use keyword search and the `search_documentation` response shape is unchanged for all callers
  - S3 Vectors vector bucket and index provisioned by a Condition-gated CloudFormation custom resource (`Custom::S3VectorIndex`); nothing is created or billed while the feature is disabled
  - Condition-gated least-privilege IAM — `bedrock:InvokeModel` scoped to the specific embedding and assist model ARNs, and `s3vectors` data-plane actions scoped to the single vector index — plus CloudWatch usage/cost metric filters under a dedicated `DocAi` metric namespace
  - New `DocAi*` CloudFormation parameters and matching `DOC_AI_*` environment variables wired to both the read-function and doc-indexer
  - Incremental index-time embedding reuse: content whose embedding input is unchanged (matching content hash, model, and dimensions) is carried forward instead of being re-embedded across index versions
  - Optional cross-region embedding override (`DocAiEmbeddingRegion` / `DOC_AI_EMBEDDING_REGION`): pins the Bedrock embedding client to a fixed alternate region for when the embedding model is unavailable in the deployment region (embedding models cannot use cross-region inference profiles); the embedding-model IAM grant follows this region. Defaults empty — the deployment region is used and behavior is unchanged when unset
  - Optional assist cross-region inference profiles (`DocAiAssistProfileRegions`): when set, `DocAiAssistModel` is treated as a Bedrock inference-profile id using AWS server-side cross-region routing, and the assist IAM grant covers the inference-profile ARN plus the assist foundation model restricted to the listed regions via the `aws:RequestedRegion` condition key (least-privilege, model-pinned). Defaults empty — no inference profile is used and behavior is unchanged when unset
  - Distinct ERROR-level `doc_ai_bedrock_model_unavailable` log line (emitted by the doc-indexer and the retrieval strategies) when a Bedrock model or inference profile is unavailable in the targeted region, alongside the existing WARN-level keyword-fallback degrade
- **Documentation Index Enhancement: `get_document` / `get_document_chunk` tools** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — New storage-only MCP tools that return the entire source file (not just a single search-result section) reconstructed from the indexed content; the server never fetches from GitHub, so on a storage miss the response identifies the requested `filePath`/`hash` and includes the file-level `githubUrl` (when derivable) for the client to fetch directly
  - Size-aware response: an oversized document returns a truncated summary plus `totalChunks`, with `get_document_chunk` used to retrieve the full content incrementally (mirroring `get_template`/`get_template_chunk`)
  - Resolvable by either a section-level `filePath` or `hash`, independent of `EnableDocAi`/`DocAiRetrievalMode`, at the same access level as keyword `search_documentation`
- **`search_documentation`: populated `githubUrl`, `repositoryType`, and `namespace`** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Search results now return a working file-level GitHub URL (release tag when the archive came from a release, otherwise the default branch) and the repository's `atlantis_repository-type`/namespace, instead of always `null`
- **`search_documentation`: `availableFilters` facets and refine-by-filter suggestions** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Additive, optional `availableFilters` block listing the distinct `type`/`subType` values (with counts) present in a result set; when `totalResults` is large the existing `suggestions` field is populated with a "narrow by type/subType" hint
- **`search_documentation`: exact-phrase ranking boost** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Keyword-mode results whose title or excerpt contain the full query phrase are boosted and re-sorted to the top of the relevance ordering; semantic/semantic-assisted ranking is unaffected
- **doc-indexer: boundary-aware excerpts** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Excerpts now prefer the first prose paragraph over leading markdown tables/code fences and trim at a sentence or word boundary, replacing the previous hard character cut that could end mid-word or mid-table row
- **X-Ray Downstream Tracing** [Spec: 0-0-6-xray-downstream-tracing](../.kiro/specs/0-0-6-xray-downstream-tracing/) — Closed the gap where AWS X-Ray traces stopped at the Lambda node and never showed downstream calls, despite active tracing being enabled stack-wide
  - Downstream X-Ray subsegments are now recorded for DynamoDB, S3, Bedrock, and S3 Vectors calls across the Read_Function, Auth_Function, Doc_Indexer, and the shared `doc-ai-common` Lambda Layer, via a new conditional `captureClient()` helper (gated on `CACHE_DATA_AWS_X_RAY_ON`/`CacheData_AWSXRayOn`, degrading to an unwrapped client when tracing is disabled or `aws-xray-sdk-core` is unavailable)
  - Activated `@63klabs/cache-data`'s existing (previously inert) X-Ray wrapping for the Read_Function's DynamoDB/S3 calls by declaring `aws-xray-sdk-core` as a production dependency
  - Fixed a pre-existing IAM gap: `AuthLambdaExecutionRole` and `CleanupExecutionRole` now attach the `AWSXRayDaemonWriteAccess` managed policy (previously missing despite `Globals.Function.Tracing: Active` applying stack-wide), so both functions can emit their own function segments
  - AWS SDK v3 X-Ray subsegments carry no resource names, so operators should expect generic per-service nodes (e.g. "DynamoDB", "Bedrock Runtime") rather than per-table or per-bucket nodes in the X-Ray service map

### Changed
- **Password validator extracted to shared asset** [Spec: 0-0-6-password-reset](../.kiro/specs/0-0-6-password-reset/) — Moved from inline in `register/index.html` to `public/js/password-validator.js`; consumed by the register, forgot-password, and profile pages
- **`assetVersion` settings key** [Spec: 0-0-6-password-reset](../.kiro/specs/0-0-6-password-reset/) — Added to `settings.json` for cache-busting the shared validator asset via `?v={{{settings.assetVersion}}}` query strings on referencing pages
- **Source Restructure: Single-Src to Multi-Src** [Spec: 0-0-6-update-to-multi-resource-spec](../.kiro/specs/0-0-6-update-to-multi-resource-spec/) — Reorganized `application-infrastructure/src/` into the Atlantis multi-resource layout so each deployable resource is fully self-contained
  - Renamed Lambda function directories: `src/lambda/read/` → `read-function/`, `auth/` → `auth-function/`, `cleanup/` → `cleanup-function/`, `indexer/` → `doc-indexer/` (CloudFormation logical IDs and `FunctionName` values unchanged; only `CodeUri` paths updated, so functions are updated in place rather than replaced)
  - Each Lambda function now owns its `.nvmrc`, `package.json` test/lint scripts, `jest.config.js`, `jest.setup.js`, and `eslint.config.js`; tests run per function
  - Converted the static site into a self-contained resource: moved static tests into `src/static/tests/` and added `.nvmrc`, `package.json`, `jest.config.js`, and `jest.setup.js` (jsdom test environment)
  - Rewrote `buildspec.yml` to iterate over `src/lambda/*/`, installing, testing, and auditing each function independently (new functions are picked up automatically); removed the central coverage-summary post-build step
  - Added a `pre_build` static-site install/test/audit step to `buildspec-postdeploy.yml`
  - Scoped the buildspec `npm audit` gate to production dependencies (`npm audit --omit=dev --audit-level=high`) in both buildspecs so advisories in dev-only test tooling (jest/babel toolchain), which is never deployed, do not fail the build; this matches the existing `--omit=dev` scope of the preceding `npm audit fix`
- **doc-indexer/read-function: hash-keyed document storage and batched metadata reads** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Replaced the per-section, per-version content body item with a single per-file `document:{fileHash}` item (version-less, de-duplicated across a file's sections, refreshed 7-day TTL each build); `search_documentation` and the semantic/assisted enrichment paths now fetch result metadata via chunked `BatchGetItem` requests (bounded `UnprocessedKeys` retry) instead of a serial `GetItem` per hit, reducing read amplification without changing result ordering

### Fixed
- **Auth Lambda: trigger-source dispatcher** [Spec: 0-0-6-password-reset](../.kiro/specs/0-0-6-password-reset/) — Cognito trigger events (e.g., `PostConfirmation_ConfirmForgotPassword`) are now echoed back unmodified instead of returning an API Gateway-shaped response, which previously caused `InvalidLambdaResponseException` on `ConfirmForgotPassword` after the password had already been changed

### Removed
- **Central `src/` root tooling** — Deleted the shared `src/package.json`, `src/package-lock.json`, `src/jest.config.js`, `src/jest.setup.js`, `src/eslint.config.js`, and `src/.nvmrc` now that each function and the static site are self-contained; the `src/` root contains only `lambda/` and `static/`
- **`DocAiVectorStore` parameter and DynamoDB vector-store backend** [Spec: 0-0-6-documentation-index-enhancement](../.kiro/specs/0-0-6-documentation-index-enhancement/) — Consolidated on S3 Vectors as the sole vector store for semantic/semantic-assisted retrieval; removed the `DocAiVectorStore` CloudFormation parameter and `DOC_AI_VECTOR_STORE` environment variable from `template.yml` and both Lambdas, and removed the DynamoDB vector-store code path (the whole-corpus-into-Lambda cosine scan)

### Dependencies
- **`doc-ai-common` Lambda Layer** [Spec: 0-0-6-bedrock-documentation-semantic-search](../.kiro/specs/0-0-6-bedrock-documentation-semantic-search/) — Bundles `@aws-sdk/client-s3vectors` as its single production dependency for the `s3-vectors` path (that client is not yet guaranteed in the Lambda runtime); all other AWS SDK clients remain dev-only and are provided by the runtime
- **`aws-xray-sdk-core@3.12.0`** [Spec: 0-0-6-xray-downstream-tracing](../.kiro/specs/0-0-6-xray-downstream-tracing/) — Added as a pinned production dependency to `read-function`, `auth-function`, `doc-indexer`, and the `doc-ai-common` layer, because the AWS Lambda managed Node.js runtime does not provide it

## v0.0.5 (2026-05-07)

### Fixed
- **CI/CD: Test suite OOM in CodeBuild** — Resolved JavaScript heap out-of-memory crash during `npm test` in constrained build environments
  - Added `--max-old-space-size=1024` to test scripts in `package.json`
  - Scoped `collectCoverageFrom` in `jest.config.js` to Lambda source directories only (was instrumenting all `node_modules`)
  - Limited Jest workers to 2 in CI (`maxWorkers: 2` when `CI=true`)
  - Reduced `numRuns` from 100 to 10 in `settings-property.test.js` (module-reloading property tests are expensive)
  - Set `CI=true` in `buildspec.yml` before test execution
- **Test: cleanup-filtering.property.test.js** — Replaced `fc.stringOf` (not available in fast-check v4) with `fc.stringMatching(/^[0-9]{10,20}$/)` to fix test suite load failure

### Added
- **Password Re-entry Confirmation Module** [Spec: 0-0-5-password-reentry-confirmation](../.kiro/specs/0-0-5-password-reentry-confirmation/)
  - New module at `application-infrastructure/src/lambda/auth/utils/password-validator.js`
  - Pure, stateless, zero-dependency CommonJS validation functions for password forms
  - Exported functions: `validateMatch`, `validatePolicy`, `validateForm`, `getAriaAttributes`, `getAriaLiveRegion`, `isReadyForSubmission`, `getFirstErrorField`
  - Exported constants: `FIELD_IDS` (DOM element ID constants), `POLICY_RULES` (Cognito policy rule constants)
  - Exported utility: `TestHarness` (testing utility exposing internals)
  - Cognito password policy enforcement (min/max length, uppercase, lowercase, number, symbol)
  - WCAG 2.1 AA accessibility support via ARIA attribute generation and live region content
  - Real-time form validation with mismatch suppression for empty confirm field
  - Submission gating and focus management for error recovery
- **Account Validation Retry** [Spec: 0-0-5-add-account-validation-retry](../.kiro/specs/0-0-5-add-account-validation-retry/)
  - Spam folder advisory displayed on the email verification step
  - Resend verification code button with 30-second initial delay, 30-second cooldown, and max 3 attempts
  - Re-registration handling for unverified accounts (UsernameExistsException triggers authentication check to determine account state before resending)
  - Login page handling for unverified accounts (UserNotConfirmedException redirects to verification)
  - Query parameter support (`?verify=<email>`) for cross-page verification flow
  - Accessibility compliance: aria-live regions, aria-describedby associations, focus management with fallback

## v0.0.4 (2026-05-04)

### Security
- **Key Hashing Upgrade** [Spec: 0-0-4-key-hashing-for-auth](../.kiro/specs/0-0-4-key-hashing-for-auth/) — Replaced HMAC-SHA256 with scrypt (N=16384, r=8, p=1) for API key hashing in auth and read lambdas, resolving GitHub security code scanning alerts #5, #6, #7, #8 (CWE-916)

### Breaking Changes
- **API Key Hashing Algorithm Change** — Existing API key hashes in DynamoDB are invalidated by the switch from HMAC-SHA256 to scrypt. Pre-production: test users must regenerate their API keys. No migration script needed.

## v0.0.3 (2026-05-03)

### Added
- **Modules Nested Directory Support** [Spec: 0-0-3-modules-nested-directory-support](../.kiro/specs/0-0-3-modules-nested-directory-support/)
  - Template discovery now supports nested subdirectories under the `modules` category (`modules/{subcategory}/{templateName}.yml`)
  - Metadata parser extracts subcategory from nested paths while preserving backward compatibility for flat categories
  - `get_template` and `list_template_versions` search subdirectories for module templates via prefix-based lookup
  - `list_categories` returns a `subcategories` array for the modules category listing discovered subcategory names
  - Deduplication logic distinguishes templates with the same name in different subcategories
  - CloudFormation indexer extracts subcategory from file paths and includes subcategory-derived tokens in search keywords
  - Schema validation rejects template names containing path separators (`/`, `\`) to prevent path traversal
- **Authentication** [Spec: 0-0-3-add-authentication](../.kiro/specs/0-0-3-add-authentication/)
  - Users can register for free to increase their hourly rate limit.
  - Registration mechanism with email loop verification
  - User profile with API key generation for MCP auth
  - Promotion code redemption (for admins to grant temporary paid access)
  - Subscription to Paid tier coming later.
  - Uses Amazon Cognito

## v0.0.2 (2026-04-09)

### Changed

- Updated logs better record request and response metrics such as tool usage.

## v0.0.1 (2026-04-02)

Initial release.
