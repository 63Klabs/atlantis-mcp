# TODO

## 0-0-9

Target: Late December 2026

- [~] Ensure keys expire after 120 days, Display api key expiration date on profile page even if api key is not displayed, Display expiration of current tier (if using a voucher, list expiration of voucher, and then underlying tier), do not display Upgrade to Paid Tier if user already has Paid or Private tier. Fold in admin based password reset from GitHub issues. Must use the v6 API (`CognitoUserPool`, `CognitoUser`) on the SDK version pinned by specs/0-0-8-pin-auth-page-cdn-script, and new pages must pass `src/static/tests/external-scripts-pinned.jest.mjs`.

- [~] Ensure all API keys expire even when used. specs/0-0-9-api-key-expiry-and-profile-updates

- [ ] Re-check the dev-tool `minimatch` overrides (remove them once eslint, @eslint/config-array, test-exclude, and jest's glob accept minimatch 11) and the 11 dismissed `deepmerge` alerts at each release (see docs/developer/release-process.md#dev-tool-overrides and specs/0-0-7-dependabot-minimatch-deepmerge)

- [ ] Remove the local deviation from the Atlantis permission-pair steering once upstream changes `atlantis-multi-resource-src.md` (https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18): the note in `.kiro/steering/openapi-spec-sync.md`, the `>!` comment above `ReadLambdaLogGroup` in `template.yml`, and the departure sentence in `docs/developer/gradual-deployment.md`

## 0-0-10

Backlog - Target January 2027

## Future

- [ ] Update account web page profile timeout, with auto page refresh and aria notification
- [ ] Migrate the auth pages to `amazon-cognito-identity-js` 10.x (new API, no global-script bundle; 6.x is `stable-5`)
- [ ] Security headers and CSP for the static site through an in-repo viewer-response CloudFront Function passed to the network stack's `CloudFrontStaticFunctionViewerResponse` parameter (network template v0.2.1 or later). Open points: where the function is defined and how its ARN reaches the network stack's parameters through the SAM config repository; whether the beta and prod network stacks already pass a viewer-response function (test checked 2026-12-10: only the `IndexRewrite` viewer-request function and no response headers policy); the per-request function cost; the function covers every static path, including `/docs/` (Redoc); CSP needs `'unsafe-inline'` or hashes for the inline page scripts and a stage-specific `connect-src` for Cognito and the API. Drop or simplify if Atlantis adds response headers policy support (see specs/0-0-8-upstream-alias-integration-report and specs/0-0-8-pin-auth-page-cdn-script, Decision Q9) Upstream request: https://github.com/63Klabs/atlantis-sam-templates/issues/19.
- [ ] Consolidate the pricing table, currently in 3 or more spots (read settings, auth settings, static site) - how to incorporate SSM Parameter store
- [ ] Add more Stack Outputs to the Application Stack. Determine what is interesting to link to for easy access or any values that may be necessary for other stacks.
- [ ] Redoc 3 migration

## Far Out

- [ ] Explore llms.txt and llms-full.txt
- [ ] Add S2S API key that is able to be rotated
- [ ] Review all documentation
- [ ] Add SES and connect to Cognito
- [ ] Supplement api key with better auth for more modern approaches to MCP auth without listing a plain text key in the MCP config file.
- [ ] Subscriptions
- [ ] Show stats including ip history on user profile
- [ ] Explore: Is there a reason to use the password based auth? Should we just do an email loop?
