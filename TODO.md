# TODO

## 0-0-8

Target: December 2026

- [x] [lint-indent-and-code-style](.kiro/specs/0-0-8-lint-indent-and-code-style/ISSUE.md) - `npm run lint` fails where Lambda packages have tab-indented files (measured: `auth-function`, `read-function`): the config requires 2 spaces but about 165 files use tabs. Pick one style, run `lint:fix`, fix the rest by hand, add `.editorconfig`, and add lint as a build gate in `buildspec.yml` (decided in PLAN.md D9)
- [x] [pin-auth-page-cdn-script](.kiro/specs/0-0-8-pin-auth-page-cdn-script/ISSUE.md) - the login, register, forgot-password, and profile pages load `amazon-cognito-identity-js@6` from jsDelivr with no exact version or integrity hash
- [x] [revive-postdeploy-tests](.kiro/specs/0-0-8-revive-postdeploy-tests/ISSUE.md) - its own spec, run second: prune phase 1 (Build-loop gate) lands on `test` first, then this spec, then the rest of prune. `tests/postdeploy` (25 suites) cannot load since the v0.0.6 move removed `src/node_modules`, no buildspec runs it, 3 tests are stale, and 9 suites test a copy of the logic
- [x] [prune-tests-and-ensure-automation](.kiro/specs/0-0-8-prune-tests-and-ensure-automation/ISSUE.md) - runs in two parts around revive-postdeploy-tests: phase 1 (tasks 1-6, the Build-loop gate) first, phase 3 (tasks 7-18) after revive lands. Prune dead, skipped, and one-off test files, run every remaining test package in a named pipeline stage, and fix Dependabot (its only npm entry points at a directory with no `package.json`) and `npm audit` coverage
- [x] [check-bucket-access-tag](.kiro/specs/0-0-8-check-bucket-access-tag/ISSUE.md) - the `atlantis-mcp:Allow=true` bucket tag is now enforced and the Read role S3 access is scoped to `AtlantisS3Buckets`. Built, deployed, and checked on `test` and `beta` at `823edb9`; `dev` is pushed. Phase R passed on `test` and `beta` after `63klabs` was tagged (all three lists return items); prod is in the same account, its buckets are tagged, and the `63klabs` tag-read grant is not needed; the only open item is the merge to `main`. Owner tasks are in the spec's `VERIFICATION.md`; spin-off issues #23 to #26 are filed
- [x] [rate-limit-record-shared-across-tiers](.kiro/specs/0-0-8-rate-limit-record-shared-across-tiers/ISSUE.md) - a tier change reuses the old tier's Sessions record until the window ends (paid/private always; registered in 00:00-00:59 UTC): fixed in v0.0.8; the PutItem race is tracked in https://github.com/63Klabs/atlantis-mcp/issues/27
- [x] [version-scoped-rollback-alarms](.kiro/specs/0-0-8-version-scoped-rollback-alarms/ISSUE.md) - the PROD rollback alarm is function-level
- [x] [Remove `ReadLambdaPermission`](.kiro/specs/0-0-8-remove-read-lambda-permission/SPEC.md) (unqualified grant) from `template.yml` - unused since 0-0-7-api-gateway-live-alias, kept one release for revert safety (v0.0.8)
- [x] [upstream-alias-integration-report](.kiro/specs/0-0-8-upstream-alias-integration-report/ISSUE.md) - report the starter alias pattern and permission-pair convention to Atlantis - filed as https://github.com/63Klabs/atlantis-starter-02-apigw-lambda-cache-data-nodejs/issues/18 and https://github.com/63Klabs/atlantis-sam-templates/issues/19

## 0-0-9

Target: Late December 2026

- [ ] Ensure keys expire after 120 days, Display api key expiration date on profile page even if api key is not displayed, Display expiration of current tier (if using a voucher, list expiration of voucher, and then underlying tier), do not display Upgrade to Paid Tier if user already has Paid or Private tier. Fold in admin based password reset from GitHub issues. Must use the v6 API (`CognitoUserPool`, `CognitoUser`) on the SDK version pinned by specs/0-0-8-pin-auth-page-cdn-script, and new pages must pass `src/static/tests/external-scripts-pinned.jest.mjs`.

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
- [ ] Supplement api key with better auth and ensure all API keys expire even when used. (Email? response Header?)
- [ ] Subscriptions
- [ ] Show stats including ip history on user profile
