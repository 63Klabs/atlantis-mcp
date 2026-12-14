# Report to the Atlantis project: starter pattern bypasses gradual deployment, and the permission-pair convention is redundant

Spun off from [0-0-7-api-gateway-live-alias PLAN.md](../0-0-7-api-gateway-live-alias/PLAN.md) (Decisions 6 and 7). This repository does not change upstream templates, starters, or upstream-managed steering. The task here is to write and send the report; the fix belongs to the Atlantis starter and steering owners.

## Summary

Two patterns published by the Atlantis project led this repository to an API that bypassed its own gradual deployment, with no error to show it:

1. The API Gateway integration in the starter is built from the function's unqualified ARN, so API traffic runs `$LATEST` while CodeDeploy shifts an alias nothing calls.
2. The steering convention of a `Permission` plus a `PermissionLive` pair per function is not needed once the integration targets the alias, because SAM generates the alias permission from the function's `Api` event.

## Finding 1: the starter builds the integration from the unqualified ARN

- Starter: `atlantis-starter-02-apigw-lambda-cache-data-nodejs` (v0.0.47 when this repository was reviewed on 2026-10-21; re-check against the current version before sending). Its OpenAPI integration URI uses `${WebService.Arn}`, while the same template sets `AutoPublishAlias` and a `DeploymentPreference`, and carries a `ConfigWebServiceLambdaPermissionLive` with the comment "Only needed in production for gradual deployments".
- Effect observed here: all three deployed stages invoked `$LATEST`. The `live` alias served zero invocations over 14 days on `test`, `beta`, and `prod` ([VERIFICATION.md](../0-0-7-api-gateway-live-alias/VERIFICATION.md), "Baseline"). No error or warning appears anywhere; the stack just never protects API callers.
- Fix verified here: `${ReadLambdaFunction.Alias}` in the OpenAPI spec. SAM's translator resolves it to `${ReadLambdaFunctionAliaslive}`, and CloudFormation expands `AWS::Include` before the SAM transform, so it works in an included OpenAPI file. The change reached `UPDATE_COMPLETE` on `test`, `beta`, and `prod` on 2026-10-28.
- Suggested starter change: reference `${<Function>.Alias}` in the OpenAPI spec when `AutoPublishAlias` is set, and add a test that fails if a function with an alias is referenced through `.Arn` (this repository's `openapi-integration-targets.test.js` is an example).

## Finding 2: the permission-pair convention

- Steering: `atlantis-multi-resource-src.md` ("CloudFormation Template Adjustments" and the per-function list) asks for `Config<ResourceName>LambdaPermission` and `Config<ResourceName>LambdaPermissionLive`, "one for PROD (Live) and one for DEV/TEST".
- Observed: for an API-triggered function with `AutoPublishAlias`, SAM generates a permission for the alias from the `Api` event, scoped to the event's method and path (here `ReadLambdaFunctionMcpV1PostPermissionStage`, source `.../POST/mcp/v1`). It was present in every stage before the change and covered the alias in the beta and prod migration deploys with no gap. `ReadLambdaPermissionLive` was deleted in the cleanup phase after the integration switched, and nothing broke ([VERIFICATION.md](../0-0-7-api-gateway-live-alias/VERIFICATION.md), "Permission findings").
- Suggested steering change: drop `PermissionLive` for API-triggered functions that use `AutoPublishAlias`, or explain the cases where it is still needed. Also note that a wildcard permission scoped to `${WebApi}/*` is broader than SAM's per-route one.
- This repository records its deviation in `.kiro/steering/openapi-spec-sync.md` and keeps the unqualified `ReadLambdaPermission` for one release (removal tracked for v0.0.8).

## Finding 3: operational notes from the rollout (for the pipeline and deployment docs)

1. **Migration deploy ordering.** CloudFormation updates the alias first and waits for the whole CodeDeploy shift before it updates the REST API. On PROD stages the stack update and the pipeline Deploy stage took about 28 minutes. During that first deploy the API still called the unqualified ARN. Observed on `beta` and `prod`.
2. **Rolled-back deploys cannot be retried.** After CodeDeploy stopped a deploy on an alarm, the stack ended `UPDATE_ROLLBACK_COMPLETE` and the pipeline's Deploy stage failed. Retrying the failed stage returned `ChangeSet [pipeline-changeset] does not exist (ChangeSetNotFound)`. Starting a new pipeline execution worked.
3. **Candidate version is deleted on rollback.** The stack rollback deleted the candidate Lambda version, so the next successful deploy's version number skips it.

## Finding 4: the network template has no response headers policy for static behaviors

`template-network-route53-cloudfront-s3-apigw` (`v0.2.1/2026-12-08`) has no response headers policy resource or parameter, so a stack built from it sends no `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, or `Referrer-Policy`. The only way to add them today is the `CloudFrontStaticFunctionViewerResponse` parameter, which needs every application to write, deploy, and pay per request for its own CloudFront Function. Request: an optional parameter that attaches a response headers policy to the static behaviors, accepting a custom policy ID or a managed policy such as `SecurityHeadersPolicy`, with an empty default so existing stacks do not change. Found in `0-0-8-pin-auth-page-cdn-script`.

## Finding 5: the starter's rollback alarm watches the whole function

Checked against `atlantis-starter-02-apigw-lambda-cache-data-nodejs` at commit `aca0f3587bb2f41401686d2f53e2e0087d10712a` (2026-12-09), by a shallow clone read on 2026-12-14.

1. **What the starter does.** `application-infrastructure/template.yml` lists only `WebServiceErrorsAlarm` in the function's `DeploymentPreference.Alarms`. That alarm has one dimension (`FunctionName`), a 900 second period, and a threshold of more than 1 error. During a shift it counts the errors of the old and the new version together, and a candidate that fails needs two errors within the 15 minute period before the alarm can fire.
2. **The documented pattern.** SAM's gradual deployment guide describes an `Errors` alarm scoped to the version being deployed: dimensions `FunctionName`, `Resource` (`<function>:live`), and `ExecutedVersion` (`!GetAtt <Function>.Version.Version`), with a short period and a threshold of 0 ([Automating updates to serverless apps](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/automating-updates-to-serverless-apps.html)).
3. **Result here.** This repository added that alarm (spec `0-0-8-version-scoped-rollback-alarms`) and ran a real failure on its `beta` stage: a candidate that threw at init. The first failed request reached the candidate while it had 10% of the traffic. The alarm went to `ALARM` 89 seconds after it, CodeDeploy stopped the deployment (`Stopped`, `ALARM_ACTIVE`) 18 seconds after the alarm and its rollback deployment succeeded, and the stack reached `UPDATE_ROLLBACK_COMPLETE` 45 seconds after the stop. The previous version answered the next request. These are single observed times, not guarantees.
4. **What the alarm cannot see.** The starter's handler (`src/lambda/web-service/index.js`) catches every exception and returns an HTTP 500 response, and its routes (`routes/index.js`) do the same. Lambda does not count a returned 500 as an error, so a version that fails every request this way never trips an `Errors` alarm of any scope. The alarm catches crashes, timeouts, out-of-memory, and init or import failures only.
5. **Hook naming.** CodeDeploy's reference PreTraffic hook function is named with the prefix `CodeDeployHook_` and needs `codedeploy:PutLifecycleEventHookExecutionStatus` to report and `lambda:InvokeFunction` on the target. CodeDeploy runs the hook with the pipeline-provided `DeployRole`, so what it may do is set by the pipeline template, not by the application template.
6. **Suggested starter change.** Put the version-scoped alarm in the deployment group and keep the function-wide alarm for notification only. Consider a PreTraffic smoke-test hook for the failures in point 4.

## Expected outcome

The Atlantis starter owners review the findings, change the starter and steering if they agree, and this repository can then drop its local deviation note from `openapi-spec-sync.md`.

## To do in this repository

1. Check the current starter version and file paths against the claims in Finding 1 and 2; adjust the wording.
2. Send the report to the Atlantis project (GitHub: 63Klabs). This file is the draft.
3. Keep the deviation in `openapi-spec-sync.md` until upstream responds.
