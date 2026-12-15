# Remove the unqualified `ReadLambdaPermission` grant

Source: the `TODO.md` item under 0-0-8, "Remove `ReadLambdaPermission` (unqualified grant) from `template.yml` - unused since 0-0-7-api-gateway-live-alias, kept one release for revert safety (v0.0.8)". The reasoning for keeping it one release is in [0-0-7-api-gateway-live-alias](../0-0-7-api-gateway-live-alias/) (PLAN.md Decision 2, design.md "Why `ReadLambdaPermission` stays").

## Intent

1. Delete the `ReadLambdaPermission` resource (`AWS::Lambda::Permission`, unqualified `ReadLambdaFunction`, principal `apigateway.amazonaws.com`, source `${WebApi}/*`) from `application-infrastructure/template.yml`.
2. Remove the comment that says it is kept for one release and tracked in `TODO.md`.
3. Update the documentation that describes it as a temporary safety net.
4. Release in v0.0.8, as scheduled.

## Given decisions

- The removal ships in v0.0.8 (the one-release retention in 0-0-7 is over).
- The `/mcp/v1` integration keeps targeting the `live` alias. SAM's generated `McpV1Post` permission stays the only grant for the Read function.
- No hand-written `Permission`/`PermissionLive` pair is added back (departure recorded in `.kiro/steering/openapi-spec-sync.md`).

## Non-goals

- No change to the Auth function's permission (`AuthLambdaPermission`); the Auth function has no alias.
- No change to the rollback alarms, the integration URI, or the OpenAPI spec.
- No edit to upstream Atlantis templates or `.kiro/steering/atlantis-multi-resource-src.md`.
