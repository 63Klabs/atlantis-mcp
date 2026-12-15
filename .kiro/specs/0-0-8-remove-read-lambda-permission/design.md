# Design Document

## Overview

This design removes `ReadLambdaPermission`, the unused API Gateway invoke grant on the Read function's unqualified ARN (`$LATEST`), from `application-infrastructure/template.yml`. It adds guard assertion T7 to the existing architecture test so an unqualified grant for an aliased function fails the Build stage, updates the gradual deployment page, the changelog, and `TODO.md`, and writes `VERIFICATION.md` with read-only checks the owner runs on `test`, `beta`, and `prod`.

Sources: [requirements.md](requirements.md) (Requirements 1 to 7), [PLAN.md](PLAN.md) (Decisions 1 to 9), [SPEC.md](SPEC.md).

### Design principles

1. **One resource out.** The only template change is the deleted resource, the deleted three-line note, and one retitled comment line. No resource, parameter, condition, or output changes (Requirement 1.6).
2. **The guard reuses the file it extends.** T7 uses `loadTemplate`, `buildCfnSchema`, `ALIASED_FUNCTIONS`, `STEERING_FILE`, `STEERING_SECTION`, and `expectNoViolations` from the Guard file. No new dependency and no new test file (Requirement 2.6).
3. **Red before green.** T7 is added and run against the unchanged template first, so the record shows it catches the real grant (Requirement 5.1).
4. **The agent stays local.** No AWS call, no request to a stage, no commit, no push (Requirement 7.3). The owner runs the stage checks.

### What is not designed here

`AuthLambdaPermission` narrowing (Decision 9), alarm or deployment preference changes, the OpenAPI spec, Lambda source, `package.json`, the buildspec, and upstream steering (Requirement 7).

### Re-check at design time (2026-12-15, `dev` at `f8f58c9`)

| Item | Found |
|------|-------|
| Working tree | Clean apart from this untracked spec directory |
| `template.yml:2143-2160` | Alias explanation (`:2143-2150`), Temporary note (`:2151-2153`), `ReadLambdaPermission` (`:2154-2160`), then `# -- Log Group with retention policy --` and `ReadLambdaLogGroup` |
| Other `AWS::Lambda::Permission` resources | `AuthLambdaPermission` (`:1334`, `FunctionName: !Ref AuthLambdaFunction`) and one at `:1606` (`FunctionName: !GetAtt DocIndexerFunction.Arn`). Neither names an aliased function, so T7 passes on both |
| `ReadLambdaFunction` `FunctionName` | `!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction'` (`:831`), loaded by the Guard file's schema as the plain string `${Prefix}-${ProjectId}-${StageId}-ReadFunction` |
| `docs/developer/gradual-deployment.md` | Paragraphs at `:145` and `:147` as cited. The guard test table at `:155-162` lists T1 to T6 |
| `.kiro/steering/openapi-spec-sync.md` | No mention of `ReadLambdaPermission` or an unqualified grant. Requirement 3.5 therefore leaves it unchanged |
| Search of `ARCHITECTURE.md`, `DEPLOYMENT.md`, `README.md`, `docs/admin-ops`, `docs/end-user` for `ReadLambdaPermission` or `unqualified` (case-insensitive) | One hit: `docs/admin-ops/deployment/README.md:83`, which describes the v0.0.7 migration in the past tense. It does not describe the grant as present |
| Read function package lint rules | `indent` 2, `quotes` single with `avoidEscape`, `semi`, `curly` all, `brace-style` 1tbs, `eqeqeq`, `prefer-const`, `no-multiple-empty-lines`, `eol-last`. No `no-template-curly-in-string`, so single-quoted strings containing `${...}` are allowed |
| `jest.config.js` | `testMatch` includes `**/tests/**/*.test.js`, so the Guard file stays collected |

## Architecture

### Permission model

| Grant | Before (v0.0.7) | After (v0.0.8) |
|-------|-----------------|----------------|
| `ReadLambdaFunctionMcpV1PostPermissionStage` (SAM, from `McpV1Post`) | On `<fn>:live`, source `.../POST/mcp/v1` | Unchanged. Only grant for the Read function |
| `ReadLambdaPermission` (hand-written) | On `<fn>` (unqualified), source `${WebApi}/*` | Deleted |
| `AuthLambdaPermission` | On the Auth function, source `${WebApi}/*` | Unchanged |

After the change, an integration that points at the Read function's unqualified ARN gets HTTP 500 from API Gateway instead of running `$LATEST`. Requests to `POST /mcp/v1` already use the alias and keep working.

### Deploy sequence per stage

CloudFormation deletes a removed resource in the cleanup phase, after every update in the stack has completed (PLAN.md Section 4.4).

- **`test` (TEST):** CodeDeploy runs `AllAtOnce`, so the delete lands seconds after the alias update.
- **`beta` and `prod` (PROD):** every pipeline deploy publishes a new version, so the alias update waits for the linear shift (about 28 minutes). The delete lands after the shift. If the shift rolls back, the stack rolls back and the grant stays.

The owner runs the stage checks after the stage's pipeline run has succeeded, which is after cleanup.

## Components and edits

### 1. Template (Requirement 1)

File: `application-infrastructure/template.yml`. Delete lines `:2151-2160` (Temporary note and resource) and retitle line `:2143`.

Before:

```yaml
  # -- Lambda permissions allowing API Gateway to Execute Read Lambda --
  # >! The /mcp/v1 integration invokes the "live" alias (see template-openapi-spec.yml).
  # >! SAM generates the permission for that alias from the McpV1Post event, scoped to
  # >! POST /mcp/v1, so no hand-written permission for the alias is needed. This repository
  # >! intentionally departs from the "Permission + PermissionLive" pair described in
  # >! .kiro/steering/atlantis-multi-resource-src.md for the Read function; see
  # >! .kiro/steering/openapi-spec-sync.md.
  # Unused since the integration moved to the alias (spec 0-0-7-api-gateway-live-alias).
  # Kept for one release so the integration URI can be reverted without a window of
  # invocation errors. Remove in v0.0.8 (tracked in TODO.md).
  ReadLambdaPermission:
    Type: "AWS::Lambda::Permission"
    Properties:
      Action: lambda:InvokeFunction
      FunctionName: !Sub "${ReadLambdaFunction}"
      Principal: apigateway.amazonaws.com
      SourceArn: !Sub "arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${WebApi}/*"
  # -- Log Group with retention policy --
  ReadLambdaLogGroup:
```

After:

```yaml
  # -- API Gateway invoke permission for the Read function: generated by SAM (see below) --
  # >! The /mcp/v1 integration invokes the "live" alias (see template-openapi-spec.yml).
  # >! SAM generates the permission for that alias from the McpV1Post event, scoped to
  # >! POST /mcp/v1, so no hand-written permission for the alias is needed. This repository
  # >! intentionally departs from the "Permission + PermissionLive" pair described in
  # >! .kiro/steering/atlantis-multi-resource-src.md for the Read function; see
  # >! .kiro/steering/openapi-spec-sync.md.
  # -- Log Group with retention policy --
  ReadLambdaLogGroup:
```

The seven `>!` lines are unchanged (Requirement 1.3). The header uses the example wording from Requirement 1.4. The block stays directly above the log group header and `ReadLambdaLogGroup`. Nothing referenced `ReadLambdaPermission` (PLAN.md R1), so no other line changes, and afterwards `grep -c ReadLambdaPermission application-infrastructure/template.yml` prints `0` (Requirement 1.5).

### 2. Guard assertion T7 (Requirements 2 and 5.3)

File: `application-infrastructure/src/lambda/read-function/tests/unit/architecture/openapi-integration-targets.test.js` (CommonJS, like the rest of the file).

#### 2.1 How loaded values look

The Guard file's schema drops short-form tags and keeps the data. A `FunctionName` therefore reaches T7 in one of these shapes:

| Written in the template | Loaded value | Requirement 2.2 item |
|-------------------------|--------------|----------------------|
| `!Ref ReadLambdaFunction` | `'ReadLambdaFunction'` | 1 |
| `!Sub '${ReadLambdaFunction}'` | `'${ReadLambdaFunction}'` | 2 |
| `!Sub '${ReadLambdaFunction.Arn}'` | `'${ReadLambdaFunction.Arn}'` | 2 |
| `!GetAtt ReadLambdaFunction.Arn` | `'ReadLambdaFunction.Arn'` | 3 |
| `!GetAtt [ReadLambdaFunction, Arn]` | `['ReadLambdaFunction', 'Arn']` | 3 |
| `{ Ref: ReadLambdaFunction }` | `{ Ref: 'ReadLambdaFunction' }` | 4 |
| `{ 'Fn::Sub': '${ReadLambdaFunction}' }` and `.Arn` variant | `{ 'Fn::Sub': '...' }` | 4 |
| `{ 'Fn::GetAtt': ReadLambdaFunction.Arn }` or `[ReadLambdaFunction, Arn]` | `{ 'Fn::GetAtt': ... }` | 4 |
| `{ 'Fn::Sub': ['${ReadLambdaFunction}', {}] }` | `{ 'Fn::Sub': ['...', {}] }` | 4 |
| `!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction'` and `{ 'Fn::Sub': '${Prefix}-${ProjectId}-${StageId}-ReadFunction' }` | the same string, bare or under `Fn::Sub` | 5 |
| `!Sub ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}]` and `{ 'Fn::Sub': ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}] }` | the two-item sequence, bare or under `Fn::Sub` | 5 |
| `!Sub ['${ReadLambdaFunction}', {}]` | `['${ReadLambdaFunction}', {}]` | Short-form counterpart of 4 (added, see "Readings of the requirements") |

Because the tag is gone, an untagged literal `FunctionName: ReadLambdaFunction` loads the same as `!Ref ReadLambdaFunction` and is also flagged. A literal function name of that form would name a function that does not exist, so flagging it costs nothing. A fully resolved literal name such as `acme-mcp-test-ReadFunction` is not caught; T7 cannot know the deployed prefix.

The check compares complete substitution text. Any value with a qualifier (`${ReadLambdaFunction}:live`, `${ReadLambdaFunction.Arn}:live`, `${Prefix}-${ProjectId}-${StageId}-ReadFunction:live`) or the alias reference `${ReadLambdaFunction.Alias}` is therefore never equal to an unqualified form, which satisfies Requirement 2.3 without a separate qualifier parser. This includes scalar and two-item `Fn::Sub` forms. No regular expression is used, so there is no backtracking risk.

#### 2.2 New constants and helpers

Added below the existing constants and helpers, with JSDoc marked `@private` like the others:

```javascript
const PERMISSION_TYPE = 'AWS::Lambda::Permission';

/**
 * Return the text from a scalar or two-item Fn::Sub value, or null for another shape.
 * The second item of a two-item substitution must be a variable mapping.
 *
 * @private
 * @param {*} value - A loaded CloudFormation substitution value.
 * @returns {string|null} The substitution text, if the value has a supported shape.
 */
function substitutionText(value) {
  if (typeof value === 'string' && value !== '') {
    return value;
  }
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && value[0] !== ''
    && value[1] !== null && typeof value[1] === 'object' && !Array.isArray(value[1])) {
    return value[0];
  }
  return null;
}

/**
 * Return the Fn::Sub text of a function's own FunctionName, or null when it has none.
 * Accepts short-form scalar and sequence values and long-form Fn::Sub scalar and sequence values.
 *
 * @private
 * @param {Object} resources - Parsed template resources.
 * @param {string} logicalId - The function logical ID.
 * @returns {string|null} The unqualified function-name substitution text, if present.
 */
function ownFunctionName(resources, logicalId) {
  const resource = resources && resources[logicalId];
  const value = resource && resource.Properties && resource.Properties.FunctionName;
  const direct = substitutionText(value);
  if (direct) {
    return direct;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return substitutionText(value['Fn::Sub']);
  }
  return null;
}

/**
 * Decide whether a loaded FunctionName names a function without a qualifier
 * (Requirement 2.2). Qualified values and ${Logical.Alias} never match (Requirement 2.3).
 *
 * @private
 * @param {*} value - A loaded permission FunctionName value.
 * @param {string} logicalId - The aliased function logical ID.
 * @param {string|null} ownName - The function's own unqualified name form.
 * @returns {boolean} Whether the value is a supported unqualified reference.
 */
function isUnqualifiedReference(value, logicalId, ownName) {
  const subForms = [`\${${logicalId}}`, `\${${logicalId}.Arn}`];
  if (ownName) {
    subForms.push(ownName);
  }
  const isGetAttPair = candidate => Array.isArray(candidate) && candidate.length === 2
    && candidate[0] === logicalId && candidate[1] === 'Arn';
  const isSubstitution = candidate => subForms.includes(substitutionText(candidate));

  if (typeof value === 'string') {
    // Short forms lose their tag on load: !Ref, !Sub, and the scalar !GetAtt
    return value === logicalId || value === `${logicalId}.Arn` || isSubstitution(value);
  }
  if (isGetAttPair(value) || isSubstitution(value)) {
    return true;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length !== 1) {
    return false;
  }
  const inner = value[keys[0]];
  switch (keys[0]) {
    case 'Ref':
      return inner === logicalId;
    case 'Fn::GetAtt':
      return inner === `${logicalId}.Arn` || isGetAttPair(inner);
    case 'Fn::Sub':
      return isSubstitution(inner);
    default:
      return false;
  }
}

/**
 * Render the T7 message for one permission (Requirement 2.4).
 *
 * @private
 * @param {string} permissionId - The permission logical ID.
 * @param {string} logicalId - The aliased function logical ID.
 * @param {*} functionName - The loaded FunctionName value.
 * @returns {string} The rendered violation.
 */
function renderUnqualifiedGrantMessage(permissionId, logicalId, functionName) {
  return [
    `${PERMISSION_TYPE} ${permissionId} grants an invoke on ${logicalId} without a qualifier.`,
    `Found FunctionName: ${JSON.stringify(functionName)}.`,
    'An unqualified grant reaches $LATEST, which CodeDeploy does not shift or roll back.',
    'The permission SAM generates from the function\'s Api event already covers the alias.',
    `See ${STEERING_FILE} ("${STEERING_SECTION}").`
  ].join('\n');
}

/**
 * Collect one violation per AWS::Lambda::Permission whose FunctionName is an unqualified
 * reference to a function in aliasedFunctions. Used by T7 and by the fixture tests.
 *
 * @private
 * @param {Object} resources - Parsed template resources.
 * @param {Array.<string>} aliasedFunctions - Function logical IDs that require qualifiers.
 * @returns {Array.<string>} Rendered violations.
 */
function collectUnqualifiedGrants(resources, aliasedFunctions) {
  const violations = [];
  Object.keys(resources || {}).forEach(permissionId => {
    const resource = resources[permissionId];
    if (!resource || resource.Type !== PERMISSION_TYPE) {
      return;
    }
    const functionName = resource.Properties && resource.Properties.FunctionName;
    aliasedFunctions.forEach(logicalId => {
      if (isUnqualifiedReference(functionName, logicalId, ownFunctionName(resources, logicalId))) {
        violations.push(renderUnqualifiedGrantMessage(permissionId, logicalId, functionName));
      }
    });
  });
  return violations;
}
```

The message names the permission's logical ID, the function, and the found `FunctionName`, and points to the steering section (Requirement 2.4). For the current template, the red run prints:

```text
AWS::Lambda::Permission ReadLambdaPermission grants an invoke on ReadLambdaFunction without a qualifier.
Found FunctionName: "${ReadLambdaFunction}".
An unqualified grant reaches $LATEST, which CodeDeploy does not shift or roll back.
The permission SAM generates from the function's Api event already covers the alias.
See .kiro/steering/openapi-spec-sync.md ("Integration Targets and Lambda Permissions").
```

#### 2.3 Fixtures (Requirement 5.3)

Fixtures are YAML text, parsed with the Guard file's own schema, so they also prove how each short form loads. Each fixture has a `functionNameYaml` value for the permission and an optional `ownFunctionNameYaml` value for `ReadLambdaFunction`; the latter defaults to the current scalar short form. It lets the test cover the two-item `!Sub` and `Fn::Sub` forms both when the permission uses the function's literal name and when the function declares that name.

```javascript
const DEFAULT_OWN_FUNCTION_NAME = "!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction'";

/** Load a fixture template with ReadLambdaFunction and one permission. */
function loadFixtureResources(fixture) {
  const ownFunctionNameYaml = fixture.ownFunctionNameYaml || DEFAULT_OWN_FUNCTION_NAME;
  const text = [
    'Resources:',
    '  ReadLambdaFunction:',
    '    Type: AWS::Serverless::Function',
    '    Properties:',
    `      FunctionName: ${ownFunctionNameYaml}`,
    '  FixturePermission:',
    '    Type: AWS::Lambda::Permission',
    '    Properties:',
    `      FunctionName: ${fixture.functionNameYaml}`
  ].join('\n');
  return yaml.load(text, { schema: buildCfnSchema() }).Resources;
}
```

`FLAGGED_FIXTURES` is an `Object.freeze`d array of these 16 objects:

| `functionNameYaml` | `ownFunctionNameYaml` when non-default | Requirement |
|--------------------|------------------------------------------|-------------|
| `!Ref ReadLambdaFunction` | | 2.2.1 |
| `!Sub '${ReadLambdaFunction}'` | | 2.2.2 |
| `!Sub '${ReadLambdaFunction.Arn}'` | | 2.2.2 |
| `!GetAtt ReadLambdaFunction.Arn` | | 2.2.3 |
| `!GetAtt [ReadLambdaFunction, Arn]` | | 2.2.3 |
| `{ Ref: ReadLambdaFunction }` | | 2.2.4 |
| `{ 'Fn::Sub': '${ReadLambdaFunction}' }` | | 2.2.4 |
| `{ 'Fn::Sub': '${ReadLambdaFunction.Arn}' }` | | 2.2.4 |
| `{ 'Fn::GetAtt': ReadLambdaFunction.Arn }` | | 2.2.4 |
| `{ 'Fn::GetAtt': [ReadLambdaFunction, Arn] }` | | 2.2.4 |
| `{ 'Fn::Sub': ['${ReadLambdaFunction}', {}] }` | | 2.2.4 |
| `!Sub ['${ReadLambdaFunction}', {}]` | | Short-form counterpart of 2.2.4 |
| `!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction'` | | 2.2.5 |
| `{ 'Fn::Sub': '${Prefix}-${ProjectId}-${StageId}-ReadFunction' }` | `{ 'Fn::Sub': '${Prefix}-${ProjectId}-${StageId}-ReadFunction' }` | 2.2.5, long scalar own name |
| `!Sub ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}]` | `!Sub ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}]` | 2.2.5, short sequence own name |
| `{ 'Fn::Sub': ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}] }` | `{ 'Fn::Sub': ['${Prefix}-${ProjectId}-${StageId}-ReadFunction', {}] }` | 2.2.5, long sequence own name |

`ACCEPTED_FIXTURES` remains an `Object.freeze`d array of five objects with the default own function name:

| `functionNameYaml` | Requirement |
|--------------------|-------------|
| `!Sub '${ReadLambdaFunction}:live'` | 2.3, 5.3 |
| `!Sub '${ReadLambdaFunction.Arn}:live'` | 2.3, 5.3 |
| `!Sub '${ReadLambdaFunction.Alias}'` | 2.3, 5.3 |
| `!Sub '${Prefix}-${ProjectId}-${StageId}-ReadFunction:live'` | 2.3 (form 5 with a qualifier) |
| `!Ref AuthLambdaFunction` | 5.3 |

The fixture objects include `label` with the displayed YAML. `it.each` uses `$label` in the test title, which keeps failure output specific without mixing positional and object interpolation. Strings that contain single quotes are written in double-quote JavaScript delimiters, which `quotes: ['error', 'single', { avoidEscape: true }]` allows.

#### 2.4 Tests

A new block, placed after `Template alias declaration`:

```javascript
  describe('Template Lambda permissions', () => {
    // >! T7 prevents an API Gateway invoke grant on $LATEST, which CodeDeploy does not
    // >! shift or roll back. Such a grant would let a route bypass the gradual deployment.
    it('T7: no Lambda permission targets an aliased function without a qualifier', () => {
      expectNoViolations(collectUnqualifiedGrants(template.Resources, ALIASED_FUNCTIONS));
    });

    it.each(FLAGGED_FIXTURES)('T7 check flags FunctionName $label', fixture => {
      const violations = collectUnqualifiedGrants(loadFixtureResources(fixture), ALIASED_FUNCTIONS);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('FixturePermission');
      expect(violations[0]).toContain(STEERING_SECTION);
    });

    it.each(ACCEPTED_FIXTURES)('T7 check accepts FunctionName $label', fixture => {
      expectNoViolations(collectUnqualifiedGrants(loadFixtureResources(fixture), ALIASED_FUNCTIONS));
    });
  });
```

T7 passes when no permission matches, including when no permission names an aliased function at all (Requirement 2.5). It does not pass vacuously in practice: T5 fails if `ReadLambdaFunction` disappears, the red run proves T7 finds the real grant, and the green run walks the template's other resources that reference `ReadLambdaFunction` (alarm dimensions, outputs) without flagging them, because only `AWS::Lambda::Permission` is checked.

The suite gains 22 tests (T7, 16 flagged, 5 accepted). No `.skip` or `.only`, so the repository's pipeline guard (G6) is unaffected.

#### 2.5 Header

The file header gets one assertion line and the spec reference (Requirement 2.1):

```text
 * Spec: .kiro/specs/0-0-7-api-gateway-live-alias/ (design.md, Components 3)
 *       .kiro/specs/0-0-8-remove-read-lambda-permission/ (T7; design.md, Component 2)
 * Requirements: 4.1 to 4.8 (0-0-7); 2.1 to 2.7 (0-0-8)
 ...
 *   T7  No AWS::Lambda::Permission in template.yml targets an aliased function without a qualifier
```

The existing sentence "The test only reads files (template-openapi-spec.yml and template.yml ...)" stays true.

### 3. Documentation (Requirement 3)

File: `docs/developer/gradual-deployment.md`.

**`:145` replaced (Requirements 3.1, 3.2):**

> For the Read function, this repository therefore has no hand-written permission. It does not use the `Permission` and `PermissionLive` pair that `atlantis-multi-resource-src.md` describes; this is a deliberate departure from that guidance. `ReadLambdaPermissionLive` was removed in v0.0.7, and `ReadLambdaPermission`, the unqualified grant scoped to `${WebApi}/*`, was removed in v0.0.8. API Gateway can no longer invoke the unqualified ARN (`$LATEST`).
>
> To revert the `/mcp/v1` integration URI to the unqualified ARN, deploy an unqualified permission first, in an earlier deploy than the URI change; T7 in the guard test then fails until `openapi-integration-targets.test.js` is changed to allow it.

The `TODO.md` link in the old paragraph goes with the "scheduled for removal" sentence.

**`:147` replaced (Requirement 3.3):**

> The deviation is recorded in three places: the comment above `ReadLambdaLogGroup` in `template.yml` (headed "API Gateway invoke permission for the Read function: generated by SAM"), the "Integration Targets and Lambda Permissions" section of [`openapi-spec-sync.md`](../../.kiro/steering/openapi-spec-sync.md), and this page.

**Guard test table (`:155-162`), one row added after T6:**

| Check | Fails when |
|-------|------------|
| T7 | An `AWS::Lambda::Permission` in `template.yml` names a function from `ALIASED_FUNCTIONS` without a qualifier, for example `!Sub "${ReadLambdaFunction}"` |

The sentence at `:153` ("keeps the integration on the alias") becomes "keeps the integration on the alias and keeps unqualified grants for aliased functions out of `template.yml`". The page would otherwise describe a test that does less than it does.

**Not edited:** `ARCHITECTURE.md`, `DEPLOYMENT.md`, `README.md`, `docs/admin-ops`, `docs/end-user` (Requirement 3.4; the search is in the Testing strategy, L6). `.kiro/steering/openapi-spec-sync.md` has no mention of the grant and stays unchanged; `atlantis-multi-resource-src.md` is not touched (Requirement 3.5).

**Links (Requirement 3.6):** the only link left in the changed text is `../../.kiro/steering/openapi-spec-sync.md`, which exists. L7 checks it.

### 4. Changelog and TODO (Requirement 4)

**Version lookup** in the final task: the newest heading must be `## v0.0.8 (unreleased)` and the only `(unreleased)` heading; otherwise stop and ask (Requirement 4.1).

**Entry**, under `### Security` in `v0.0.8 (unreleased)`, placed directly after the existing entry "`template.yml`: the Read role reads only the configured buckets" (Requirement 4.4):

```markdown
- **`template.yml`: no API Gateway grant on the Read function's `$LATEST`** - API Gateway can no longer invoke the Read function's unqualified ARN (`$LATEST`), because the unused `ReadLambdaPermission` grant for every method and path of the API was removed. Requests to `/mcp/v1` go through the `live` alias and are not affected, so no action is needed; this affects v0.0.1 through v0.0.7. [Spec: 0-0-8-remove-read-lambda-permission](.kiro/specs/0-0-8-remove-read-lambda-permission/)
```

Two sentences, no severity, no exploit detail (Requirement 4.3). No dated section and no intro text changes (Requirement 4.5). The `- TODO` line under the v0.0.8 heading is intro text and stays.

**`TODO.md` line 15** (Requirement 4.6):

Before:

```markdown
- [ ] Remove `ReadLambdaPermission` (unqualified grant) from `template.yml` - unused since 0-0-7-api-gateway-live-alias, kept one release for revert safety (v0.0.8)
```

After:

```markdown
- [x] [Remove `ReadLambdaPermission`](.kiro/specs/0-0-8-remove-read-lambda-permission/SPEC.md) (unqualified grant) from `template.yml` - unused since 0-0-7-api-gateway-live-alias, kept one release for revert safety (v0.0.8)
```

### 5. Record: `VERIFICATION.md` (Requirements 3.4, 5, 6)

File: `.kiro/specs/0-0-8-remove-read-lambda-permission/VERIFICATION.md`. The implementing agent creates it at the first local run and fills the local sections. The owner fills the stage sections.

```markdown
# Verification record: 0-0-8-remove-read-lambda-permission

## Local validation
### L1 Red run (before the template edit)
### L2 Green run (after the template edit)
### L3 Template search
### L4 Lint and full suite
### L5 Jest processes
### L6 Documentation search
### L7 Links
### L8 Changed files
### L9 Affected-release range

## Stage checks
### Setup
### test
### beta
### prod
### If a check fails
```

#### Stage checks: setup text

The Record tells the owner:

- Run each stage's checks after that stage's pipeline run for this change has succeeded, `test` first, then `beta`, then `prod`. On `beta` and `prod` that is about 30 minutes after the push, because of the linear shift.
- Set `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, `PROFILE`, and `MCP_ENDPOINT` in the shell, or load them from your git-ignored stage file. `MCP_ENDPOINT` is the stage's full `https://.../mcp/v1` URL. If the stage has `ApiIsBehindCloudFront` set to `true`, use the CloudFront URL; the raw `execute-api` URL answers 401 without the origin secret, which is expected and is not a failure of this change.
- The commands need the AWS CLI, `jq`, `curl`, and bash.
- Record only PASS or FAIL, whether the expected statement is present, the date, and the deployed commit. Do not paste policy text, ARNs, account IDs, API IDs, or keys into the Record.

#### Stage checks: commands

Each stage subsection repeats this block with its own stage name in the first line (Requirement 6.2). All three calls are read-only.

```bash
set +x
EXPECTED_STAGE=test   # beta or prod in the other subsections
missing=0
for variable in PREFIX PROJECT_ID STAGE_ID REGION PROFILE MCP_ENDPOINT; do
  if [ -z "${!variable:-}" ]; then
    echo "STOP: ${variable} is not set"
    missing=1
  fi
done

# >! Do not make an AWS or HTTP call when variables are missing or target another stage.
if [ "$missing" -ne 0 ]; then
  echo "STOP: set the listed variables before running the checks"
elif [ "$STAGE_ID" != "$EXPECTED_STAGE" ]; then
  echo "STOP: STAGE_ID is '$STAGE_ID', this subsection is '$EXPECTED_STAGE'"
else
  # Check 1: no ReadLambdaPermission statement on the unqualified function
  out="$(aws lambda get-policy --function-name "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction" \
    --region "$REGION" --profile "$PROFILE" --no-cli-pager --query Policy --output text 2>&1)"; rc=$?
  if [ "$rc" -ne 0 ]; then
    case "$out" in
      *ResourceNotFoundException*) echo "check 1: PASS (the unqualified function has no policy)" ;;
      *) echo "check 1: ERROR (get-policy exit $rc)" ;;
    esac
  else
    n="$(printf '%s' "$out" | jq '[.Statement[] | select((.Sid // "") | contains("ReadLambdaPermission-"))] | length')"
    if [ "$n" = "0" ]; then echo "check 1: PASS (no ReadLambdaPermission statement)"; else echo "check 1: FAIL ($n ReadLambdaPermission statement(s))"; fi
  fi

  # Check 2: the SAM statement for POST /mcp/v1 is on the live alias
  n="$(aws lambda get-policy --function-name "${PREFIX}-${PROJECT_ID}-${STAGE_ID}-ReadFunction" --qualifier live \
    --region "$REGION" --profile "$PROFILE" --no-cli-pager --query Policy --output text \
    | jq '[.Statement[] | select(.Principal.Service == "apigateway.amazonaws.com")
           | select((.Condition.ArnLike["AWS:SourceArn"] // "") | endswith("/POST/mcp/v1"))] | length')"
  if [ "${n:-0}" -ge 1 ] 2>/dev/null; then echo "check 2: PASS (alias statement present)"; else echo "check 2: FAIL (alias statement absent)"; fi

  # Check 3: one unkeyed server/discover request answers 200
  # >! HTTPS only, and the allowlist keeps the value from adding curl options
  if [[ "$MCP_ENDPOINT" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$ && "$MCP_ENDPOINT" == */mcp/v1 ]]; then
    code="$(curl -sS --proto '=https' --max-time 15 -o /dev/null -w '%{http_code}' -X POST \
      -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
      --data '{"jsonrpc":"2.0","id":1,"method":"server/discover"}' "$MCP_ENDPOINT")"
    if [ "$code" = "200" ]; then echo "check 3: PASS (HTTP $code)"; else echo "check 3: FAIL (HTTP ${code:-no response})"; fi
  else
    echo "check 3: STOP (MCP_ENDPOINT is not an https URL ending in /mcp/v1)"
  fi
fi
```

Check 1 matches `ReadLambdaPermission-` in the `Sid`, which CloudFormation writes as `<stack>-ReadLambdaPermission-<suffix>` (0-0-7 VERIFICATION.md, beta and prod results). A `ResourceNotFoundException` passes: after the delete, the unqualified function may have no policy left, and `GetPolicy` returns that error when the resource does not exist ([GetPolicy errors](https://docs.aws.amazon.com/lambda/latest/api/API_GetPolicy.html)). This is not confirmed against a live function; the first `test` run settles it, and the owner notes which of the two PASS lines appeared.

Check 2 relies on the shape Lambda uses for an API Gateway grant: `Principal.Service` and `Condition.ArnLike["AWS:SourceArn"]`. 0-0-7 VERIFICATION.md recorded that statement on `<fn>:live` with a source ending in `/POST/mcp/v1`.

Check 3 sends one request with no API key. `curl` captures no body and returns only the HTTP status code; the surrounding shell labels the outcome PASS or FAIL (Requirement 6.2.3).

#### Stage checks: result table per stage

```markdown
| Check | Expected | Result (PASS / FAIL) | Date (UTC) | Deployed commit |
|-------|----------|----------------------|------------|-----------------|
| 1 Unqualified policy | No `ReadLambdaPermission-` statement, or `ResourceNotFoundException` | | | |
| 2 Alias policy | Statement for `apigateway.amazonaws.com` with source ending `/POST/mcp/v1` present | | | |
| 3 `server/discover` | HTTP 200 | | | |
```

#### Stage checks: if a check fails (Requirement 6.5)

> Stop. Do not promote to the next stage. Revert the commit on `dev` with `git revert` and promote the revert through the pipeline in the usual order (`dev`, `test`, `beta`, `main`) up to the affected stage. Do not add a permission in the console or with `aws lambda add-permission`.

A failure of check 2 or 3 would not be caused by deleting the unqualified grant, but promotion still stops until the cause is known.

## Testing strategy

All commands run from a shell. No test spawns another test, and `npm test` is never called from inside a test. The Read function package must have `node_modules` installed; if `node_modules/jest/bin/jest.js` is missing, run `npm ci` there first (no tracked file changes).

`GUARD` below stands for this command, run from `application-infrastructure/src/lambda/read-function`:

```bash
timeout 120s node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/architecture/openapi-integration-targets.test.js
```

| Step | Command | Expected and recorded | Requirement |
|------|---------|----------------------|-------------|
| L5a | `pgrep -af jest \|\| echo "no jest processes"` before every Jest run (the baseline suite, L1, L2, and the final suite) | `no jest processes` | 5.5 |
| L1 | `GUARD`, after T7 and the fixtures are added and before the template edit | T7 fails and its message names `ReadLambdaPermission` and `"${ReadLambdaFunction}"`; T1 to T6 and the 21 fixture tests pass | 5.1, 5.3 |
| L2 | `GUARD`, after the template edit | T1 to T7 and all 21 fixture tests pass | 1.7, 5.2 |
| L3 | `grep -c ReadLambdaPermission application-infrastructure/template.yml` | `0` | 1.5 |
| L4 | `npm run lint`, then `NODE_ENV=test timeout 600s npm test`, in the Read function package | No errors, no warnings; suite and test counts recorded | 5.4 |
| L5b | `pgrep -af jest \|\| echo "no jest processes"` after each run | `no jest processes` | 5.5 |
| L6 | `grep -rn -i -e ReadLambdaPermission -e unqualified ARCHITECTURE.md DEPLOYMENT.md README.md docs/admin-ops docs/end-user` | Only `docs/admin-ops/deployment/README.md:83`, historical, recorded as not describing the grant as present | 3.4 |
| L7 | `test -f` on each link target in the changed text of the page, `CHANGELOG.md`, and `TODO.md` | All exist | 3.6 |
| L8 | `git diff --stat` and `git status --short` | Tracked changes only in `template.yml`, the Guard file, `docs/developer/gradual-deployment.md`, `CHANGELOG.md`, `TODO.md`; untracked files only in this spec directory | 5.6, 7.1 |
| L9 | `git tag --list 'v0.0.*'`; if tags do not provide each release snapshot, `git log -S 'ReadLambdaPermission:' --format='%h %ad %s' --date=short -- application-infrastructure/template.yml`, `git log -G '^[[:space:]]*ReadLambdaPermission:' --format='%h %ad %s' --date=short -- application-infrastructure/template.yml`, and `grep -nE '^## v0\.0\.[1-7] \([0-9]{4}-[0-9]{2}-[0-9]{2}\)' CHANGELOG.md` | Use an available release tag for each release snapshot. If no complete tags exist, record that the permission was introduced on 2026-02-24, its declaration has no later history change before this feature, and the dated v0.0.1 through v0.0.7 headings are later than that date. Do not treat the commit that last edited a changelog heading as a release snapshot. | 4.3 |

`git diff --stat` does not list untracked files, so L8 also records `git status --short` to show the spec directory is the only untracked path.

## Error handling and rollback

| Case | Handling |
|------|----------|
| L1 shows T7 passing on the unchanged template | Stop. The check does not find the real grant; fix the helper before editing the template |
| L1 shows T1 to T6 failing | Stop. A schema or helper change broke the existing assertions |
| The pipeline deploy fails | CloudFormation rolls the stack back and the grant stays. Nothing depends on it |
| A stage check fails | The Record's "If a check fails" text: stop promotion, revert through the pipeline |
| A later revert of the integration URI | Needs the unqualified permission in an earlier deploy (page text, Component 3); T2 and T7 then need deliberate edits |

## Security considerations

- The change removes an invoke grant that covered every method and path of the API on `$LATEST`. This applies least privilege (`AGENTS.md` 3.3) and makes a mistaken unqualified integration fail with 500 instead of bypassing CodeDeploy.
- T7 reads repository files only. Fixture text is constant and parsed with the same restricted schema as the template.
- The stage commands are read-only, validate `MCP_ENDPOINT` against an HTTPS allowlist before `curl` sees it, send no key, print no response body, and print only counts and status codes. The Record forbids pasting policy text, ARNs, account IDs, API IDs, and keys.
- The changelog entry states the effect and the affected range and claims no severity (Requirement 4.3).

## Readings of the requirements

These are choices where the requirements leave room. Each is small and easy to change.

1. **Changelog component name in backticks.** Requirement 4.2 requires the bold title to start with the backticked component name `template.yml`. This matches the two existing `template.yml` entries in v0.0.8 and the changelog convention for code identifiers.
2. **Short-form `!Sub` sequence.** Requirement 2.2 lists the two-item sequence only for the long form `Fn::Sub`. The short form `!Sub ['${ReadLambdaFunction}', {}]` loads as a bare two-item array, so T7 also flags it and one fixture covers it.
3. **Fixtures as YAML text.** Requirement 5.3 asks for in-memory fixtures that call T7's check. Writing them as YAML and loading them with `buildCfnSchema` also tests the assumption in Component 2.1 about how each short form loads.
4. **Guard test table and `:153` sentence on the gradual deployment page.** Requirement 3 names the paragraphs at `:145` and `:147`. The same page lists the guard test's checks as T1 to T6; leaving T7 out would make it inaccurate (`AGENTS.md` section 9). The edit stays within the page Requirement 5.6 allows.

## Requirement traceability

| Requirement | Design |
|-------------|--------|
| 1.1, 1.2, 1.5 | Component 1; L3 |
| 1.3, 1.4 | Component 1, "After" block |
| 1.6 | Component 1; L8 |
| 1.7 | L2 |
| 2.1, 2.7 | Components 2.4, 2.5 |
| 2.2, 2.3 | Components 2.1, 2.2 |
| 2.4 | Component 2.2, message |
| 2.5 | Component 2.4 |
| 2.6 | Design principle 2; Component 2.2 |
| 3.1 to 3.3 | Component 3 |
| 3.4 | Component 3 "Not edited"; L6 |
| 3.5 | Re-check table; Component 3 |
| 3.6 | Component 3 "Links"; L7 |
| 4.1 to 4.6 | Component 4; L9 |
| 5.1 to 5.6 | Testing strategy L1 to L8; Component 2.3 |
| 6.1 to 6.5 | Component 5 |
| 7.1 to 7.4 | Design principles 1 and 4; L8 |

## Implementation order

1. Confirm the clean tree and the line numbers in the re-check table; L5a. Run the baseline suite, record its count, and run L5b before editing.
2. Add the T7 helpers, fixtures, tests, and header lines to the Guard file. Create `VERIFICATION.md` with the section skeleton. Run L1 and record it; L5b.
3. Edit `template.yml` (Component 1). Run L2 and L3 and record them; L5b.
4. Edit `docs/developer/gradual-deployment.md` (Component 3). Run L7 for the page.
5. Run L4 and record the counts; L5b.
6. Write the stage checks section of `VERIFICATION.md` (Component 5).
7. Final task: version lookup, affected-range evidence (L9), changelog entry, `TODO.md` line (Component 4); L6, L7 for `CHANGELOG.md` and `TODO.md`, L8; L5b. Leave everything uncommitted.

## Open points carried into implementation

- Whether check 1 prints the `ResourceNotFoundException` PASS line or the "no statement" PASS line is learned on the first `test` run. Either passes.
