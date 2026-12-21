// Tests for templates/agent-access.yml (Requirement 17, criteria 2 to 8 and SEC-REQ-17.8).
//
// The template is parsed with js-yaml and a schema that turns each CloudFormation tag into its
// long form (`!Sub x` becomes `{ 'Fn::Sub': 'x' }`). Nothing is deployed and no AWS call is made:
// the tests read the file and check its structure, and the checker functions are run against
// mutated copies so the tests prove they would catch a fault. The `Fn::ForEach` loop is read as
// written (one role body for the loop identifier `StageId`); CloudFormation is not run.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import fc from 'fast-check';
import yaml from 'js-yaml';
import { OPERATIONS } from '../scripts/lib/ops.mjs';

const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'agent-access.yml');
const TEXT = readFileSync(TEMPLATE_PATH, 'utf8');
const NAMING_TABLE = JSON.parse(readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'naming', 'atlantis.json'), 'utf8'
));

function fcOptions() {
  const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now();
  return { numRuns: 50, seed, verbose: 1 };
}

// ---------------------------------------------------------------------------------------------
// Parsing

const SHORT_FORMS = {
  Ref: ['scalar'],
  Condition: ['scalar'],
  GetAtt: ['scalar', 'sequence'],
  Sub: ['scalar', 'sequence'],
  Not: ['sequence'],
  Equals: ['sequence'],
  Contains: ['sequence'],
  Or: ['sequence'],
  And: ['sequence'],
  If: ['sequence'],
  Join: ['sequence'],
  Select: ['sequence'],
  Split: ['sequence'],
  FindInMap: ['sequence'],
  GetAZs: ['scalar', 'sequence'],
  ImportValue: ['scalar', 'mapping'],
  Base64: ['scalar', 'mapping'],
  Cidr: ['sequence']
};

function cloudFormationSchema() {
  const types = [];
  for (const [name, kinds] of Object.entries(SHORT_FORMS)) {
    const key = name === 'Ref' || name === 'Condition' ? name : `Fn::${name}`;
    for (const kind of kinds) {
      types.push(new yaml.Type(`!${name}`, {
        kind,
        construct: (data) => {
          if (name === 'GetAtt' && typeof data === 'string') {
            const dot = data.indexOf('.');
            return { [key]: [data.slice(0, dot), data.slice(dot + 1)] };
          }
          return { [key]: data };
        }
      }));
    }
  }
  return yaml.DEFAULT_SCHEMA.extend(types);
}

function parseTemplate(text) {
  return yaml.load(text, { schema: cloudFormationSchema() });
}

const DOC = parseTemplate(TEXT);

// ---------------------------------------------------------------------------------------------
// Helpers

const asArray = (value) => (Array.isArray(value) ? value : [value]);

/** The `Fn::ForEach::AgentRoles` block as `{ identifier, collection, logicalId, role }`. */
function stageRoleOf(doc) {
  const block = doc.Resources['Fn::ForEach::AgentRoles'];
  const [identifier, collection, body] = block;
  const [logicalId] = Object.keys(body);
  return { identifier, collection, logicalId, role: body[logicalId] };
}

const stageStatementsOf = (doc) => stageRoleOf(doc).role.Properties.Policies[0].PolicyDocument.Statement;
const gitStatementsOf = (doc) => doc.Resources.AgentGitRole.Properties.Policies[0].PolicyDocument.Statement;
const bySid = (statements, sid) => statements.find((statement) => statement.Sid === sid);

const VARS = {
  Prefix: 'acme',
  ProjectId: 'myapp',
  StageId: 'test',
  ProdStageIdPattern: 'prod',
  SsmRoot: 'DEV',
  RepositoryName: 'myrepo',
  'AWS::Partition': 'aws',
  'AWS::Region': 'us-east-1',
  'AWS::AccountId': '111111111111'
};

/** Fills every `Fn::Sub` in a value. A `Ref` stays as written. An unknown name throws. */
function expand(node, vars = VARS) {
  if (Array.isArray(node)) {
    return node.map((item) => expand(item, vars));
  }
  if (node && typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.length === 1 && keys[0] === 'Fn::Sub') {
      return String(node['Fn::Sub']).replace(/\$\{([^}]+)\}/g, (_whole, name) => {
        if (!(name in vars)) {
          throw new Error(`unknown Sub variable ${name}`);
        }
        return vars[name];
      });
    }
    return Object.fromEntries(keys.map((key) => [key, expand(node[key], vars)]));
  }
  return node;
}

/** IAM wildcard matching: `*` is any run of characters and `?` is one character. */
function iamMatches(pattern, value) {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`).test(value);
}

const allowStatements = (statements) => statements.filter((statement) => statement.Effect === 'Allow');
const denyStatements = (statements) => statements.filter((statement) => statement.Effect === 'Deny');

// The actions of Requirements 7.12 and 8.5 that the stage role allows, plus kms:Decrypt (17.3).
// sts:GetCallerIdentity needs no Allow and is named in the NotAction list only (task 4.2 reading).
const EXPECTED_ALLOWED_ACTIONS = [
  'codepipeline:ListPipelineExecutions', 'codepipeline:GetPipelineExecution',
  'codepipeline:GetPipelineState', 'codepipeline:ListActionExecutions',
  'codebuild:BatchGetBuilds', 'codebuild:BatchGetProjects',
  'logs:FilterLogEvents', 'logs:DescribeLogStreams', 'logs:DescribeLogGroups',
  'cloudformation:DescribeStacks', 'cloudformation:DescribeStackResource',
  'cloudformation:DescribeStackResources', 'cloudformation:DescribeStackEvents',
  'cloudwatch:DescribeAlarms', 'cloudwatch:DescribeAlarmHistory', 'cloudwatch:GetMetricStatistics',
  'codedeploy:GetDeploymentGroup', 'codedeploy:ListDeployments', 'codedeploy:GetDeployment',
  'lambda:GetFunctionConfiguration',
  'ssm:GetParameter', 'kms:Decrypt', 'iam:SimulatePrincipalPolicy'
];

// Write verbs by action name, not by the Service Authorization Reference access level, because the
// reference classes kms:Decrypt as Write and Requirement 17.3 requires it (V12 note 1).
const WRITE_VERB = new RegExp(
  '^(Put|Create|Delete|Update|Start|Stop|Invoke|Send|Tag|Untag|Attach|Detach|Set|Register|Deregister|'
  + 'Cancel|Retry|Execute|Run|Enable|Disable|Modify|Add|Remove|Apply|Approve|Reject|Publish|Reset|'
  + 'Rollback|Import|Associate|Disassociate|Revoke|Grant|Terminate|Reboot|Restore|Write|Upload|Pass|'
  + 'Assume|Encrypt|ReEncrypt|GenerateData|Schedule|Submit|Git)'
);
const READ_VERB = /^(Get|List|Describe|Filter|BatchGet|Simulate)/;

// Four parameter patterns of criterion 4 (the partition and the "arn:*" forms differ per statement).
const DEPLOYED_PATHS = ['parameter/TEST/*', 'parameter/PROD/*', 'parameter/*/TEST/*', 'parameter/*/PROD/*'];

// ---------------------------------------------------------------------------------------------
// The checkers. They are functions of a parsed document so the tests can run them on mutated copies.

/**
 * SEC-REQ-17.8: names every `Allow` that has `*`, a service-wide action, or a write verb.
 * The stage role is checked for write verbs. The git role is checked for wildcards, and its two
 * actions are pinned by a separate test (criterion 6 requires GitPush).
 */
function findAllowViolations(doc) {
  const problems = [];
  const stageStatements = allowStatements(stageStatementsOf(doc));
  const gitStatements = doc.Resources.AgentGitRole ? allowStatements(gitStatementsOf(doc)) : [];
  const groups = [['stage', stageStatements, true], ['git', gitStatements, false]];
  for (const [label, statements, checkVerbs] of groups) {
    for (const statement of statements) {
      const where = `${label} ${statement.Sid ?? '(no Sid)'}`;
      if (statement.NotAction !== undefined) {
        problems.push(`${where}: Allow with NotAction`);
      }
      for (const action of asArray(statement.Action ?? [])) {
        if (action === '*' || /:\*$/.test(action) || action.includes('*')) {
          problems.push(`${where}: wildcard action ${action}`);
          continue;
        }
        const name = action.split(':')[1] ?? '';
        if (!checkVerbs) {
          continue;
        }
        if (action === 'kms:Decrypt') {
          const condition = statement.Condition ?? {};
          const hasViaService = condition.StringEquals && 'kms:ViaService' in condition.StringEquals;
          const hasContext = condition.StringLike && 'kms:EncryptionContext:PARAMETER_ARN' in condition.StringLike;
          if (!hasViaService || !hasContext) {
            problems.push(`${where}: kms:Decrypt without ViaService and encryption context`);
          }
          continue;
        }
        if (WRITE_VERB.test(name)) {
          problems.push(`${where}: write verb ${action}`);
        } else if (!READ_VERB.test(name)) {
          problems.push(`${where}: not a read verb ${action}`);
        }
      }
    }
  }
  return problems;
}

/** Criterion 4: the names of the denies that are missing or wrong in the stage role. */
function findMissingDenies(doc) {
  const missing = [];
  const denies = denyStatements(stageStatementsOf(doc));
  const allowed = new Set(
    allowStatements(stageStatementsOf(doc)).flatMap((statement) => asArray(statement.Action))
  );

  const outside = denies.find((statement) => statement.NotAction);
  const outsideActions = new Set(outside ? asArray(outside.NotAction) : []);
  const expectedOutside = new Set([...allowed, 'sts:GetCallerIdentity']);
  if (!outside || outside.Resource !== '*'
    || outsideActions.size !== expectedOutside.size
    || [...expectedOutside].some((action) => !outsideActions.has(action))) {
    missing.push('NotAction deny of every action outside the allowlist');
  }

  const prod = denies.find((statement) => statement.Action === '*' && statement.Sid === 'DenyProd');
  const prodResources = prod ? asArray(expand(prod.Resource)) : [];
  if (!prod || prodResources.length === 0
    || !prodResources.every((pattern) => pattern.includes('myapp-prod'))) {
    missing.push('deny on every action against prod-named resources');
  }

  const parameters = denies.find((statement) => statement.Action === 'ssm:GetParameter*');
  const parameterResources = parameters ? asArray(expand(parameters.Resource)) : [];
  const expectedParameters = DEPLOYED_PATHS.map((path) => `arn:aws:ssm:*:*:${path}`);
  if (!parameters || expectedParameters.some((arn) => !parameterResources.includes(arn))
    || parameterResources.length !== expectedParameters.length) {
    missing.push('deny on ssm:GetParameter* for the TEST and PROD trees');
  }

  const byPath = denies.find((statement) => statement.Action === 'ssm:GetParametersByPath');
  if (!byPath || byPath.Resource !== '*') {
    missing.push('deny on ssm:GetParametersByPath for every resource');
  }

  const decrypt = denies.find((statement) => statement.Action === 'kms:Decrypt');
  const patterns = decrypt?.Condition?.StringLike?.['kms:EncryptionContext:PARAMETER_ARN'];
  const expectedPatterns = DEPLOYED_PATHS.map((path) => `arn:*:ssm:*:*:${path}`);
  if (!decrypt || decrypt.Resource !== '*' || !patterns
    || patterns.length !== expectedPatterns.length
    || expectedPatterns.some((pattern) => !patterns.includes(pattern))) {
    missing.push('deny on kms:Decrypt for the TEST and PROD encryption contexts');
  }
  return missing;
}

// ---------------------------------------------------------------------------------------------
// Tests

describe('agent-access.yml structure (Requirement 17.1)', () => {
  it('parses with the CloudFormation tags and has the expected top-level keys', () => {
    expect(DOC.AWSTemplateFormatVersion).toBe('2010-09-09');
    expect(DOC.Transform).toBe('AWS::LanguageExtensions');
    expect(Object.keys(DOC)).toEqual(expect.arrayContaining(
      ['Parameters', 'Rules', 'Conditions', 'Resources', 'Outputs']
    ));
    expect(DOC.Resources['Fn::ForEach::AgentRoles']).toHaveLength(3);
  });

  it('declares exactly the seven parameters of criterion 1, with the stated types and defaults', () => {
    const parameters = DOC.Parameters;
    expect(Object.keys(parameters).sort()).toEqual([
      'AgentPrincipalArns', 'AgentStageIds', 'Prefix', 'ProdStageIdPattern', 'ProjectId',
      'RepositoryName', 'SourceType', 'SsmRoot'
    ].sort());
    expect(parameters.AgentStageIds).toMatchObject({ Type: 'CommaDelimitedList', Default: 'test,beta' });
    expect(parameters.ProdStageIdPattern).toMatchObject({ Type: 'String', Default: 'prod' });
    expect(parameters.AgentPrincipalArns.Type).toBe('CommaDelimitedList');
    expect(parameters.AgentPrincipalArns.Default).toBeUndefined();
    expect(parameters.SsmRoot).toMatchObject({ Type: 'String', Default: 'DEV' });
    expect(parameters.SourceType.AllowedValues).toEqual(['codecommit', 'github']);
    expect(parameters.RepositoryName.Type).toBe('String');
  });

  it('gives Prefix and ProjectId the Atlantis patterns and lengths', () => {
    const prefix = new RegExp(DOC.Parameters.Prefix.AllowedPattern);
    const project = new RegExp(DOC.Parameters.ProjectId.AllowedPattern);
    for (const good of ['ab', 'acme', 'a1-b2c3', 'abcdefgh']) {
      expect(prefix.test(good)).toBe(true);
    }
    for (const bad of ['a', 'abcdefghi', 'Acme', '1abc', 'abc-', 'ab_c', '']) {
      expect(prefix.test(bad)).toBe(false);
    }
    expect(project.test('ab')).toBe(true);
    expect(project.test('a'.repeat(26))).toBe(true);
    for (const bad of ['a', 'a'.repeat(27), 'My-app', 'app-', '9app']) {
      expect(project.test(bad)).toBe(false);
    }
  });

  it('keeps SsmRoot to one segment and refuses TEST and PROD by a Rule', () => {
    const root = new RegExp(DOC.Parameters.SsmRoot.AllowedPattern);
    expect(root.test('DEV')).toBe(true);
    expect(root.test('/DEV/')).toBe(false);
    expect(root.test('DEV/app')).toBe(false);
    expect(root.test('')).toBe(false);
    const assertion = DOC.Rules.SsmRootIsNotDeployed.Assertions[0].Assert;
    const listed = assertion['Fn::Not'][0]['Fn::Contains'][0];
    expect(listed).toEqual(expect.arrayContaining(['TEST', 'PROD', 'test', 'prod']));
    expect(assertion['Fn::Not'][0]['Fn::Contains'][1]).toEqual({ Ref: 'SsmRoot' });
  });

  it('has the Rules that keep prod out of AgentStageIds and require RepositoryName for codecommit', () => {
    expect(Object.keys(DOC.Rules).sort()).toEqual(
      ['AgentStageIdsExcludeProd', 'RepositoryNameForCodeCommit', 'SsmRootIsNotDeployed']
    );
    const excludeProd = DOC.Rules.AgentStageIdsExcludeProd.Assertions[0].Assert;
    expect(excludeProd['Fn::Not'][0]['Fn::Contains']).toEqual(
      [{ Ref: 'AgentStageIds' }, { Ref: 'ProdStageIdPattern' }]
    );
    const repository = DOC.Rules.RepositoryNameForCodeCommit.Assertions[0].Assert['Fn::Or'];
    expect(repository[0]['Fn::Not'][0]['Fn::Equals']).toEqual([{ Ref: 'SourceType' }, 'codecommit']);
    expect(repository[1]['Fn::Not'][0]['Fn::Equals']).toEqual([{ Ref: 'RepositoryName' }, '']);
  });
});

describe('stage roles and trust (Requirement 17.2)', () => {
  const { identifier, collection, logicalId, role } = stageRoleOf(DOC);

  it('loops over AgentStageIds with the identifier StageId and a logical ID built from it', () => {
    expect(identifier).toBe('StageId');
    expect(collection).toEqual({ Ref: 'AgentStageIds' });
    expect(logicalId).toBe('AgentReadOnlyRole&{StageId}');
    expect(role.Type).toBe('AWS::IAM::Role');
  });

  it('names the role Prefix-ProjectId-StageId-AgentReadOnly', () => {
    expect(expand(role.Properties.RoleName)).toBe('acme-myapp-test-AgentReadOnly');
    expect(role.Properties.RoleName).toEqual({ 'Fn::Sub': '${Prefix}-${ProjectId}-${StageId}-AgentReadOnly' });
  });

  it('trusts AgentPrincipalArns only, for sts:AssumeRole, with a session name of agent-*', () => {
    const statements = role.Properties.AssumeRolePolicyDocument.Statement;
    expect(statements).toHaveLength(1);
    expect(statements[0]).toEqual({
      Effect: 'Allow',
      Principal: { AWS: { Ref: 'AgentPrincipalArns' } },
      Action: 'sts:AssumeRole',
      Condition: { StringLike: { 'sts:RoleSessionName': 'agent-*' } }
    });
  });

  it('has no wildcard principal and no account root in the trust policy text', () => {
    const trust = JSON.stringify(role.Properties.AssumeRolePolicyDocument);
    expect(trust).not.toMatch(/"AWS":"\*"/);
    expect(trust).not.toMatch(/:root/);
    expect(trust).not.toMatch(/"Principal":"\*"/);
  });
});

describe('stage role allows (Requirement 17.3)', () => {
  const statements = stageStatementsOf(DOC);
  const allows = allowStatements(statements);
  const allowedActions = allows.flatMap((statement) => asArray(statement.Action));

  it('has unique Sids', () => {
    const sids = statements.map((statement) => statement.Sid);
    expect(sids.every(Boolean)).toBe(true);
    expect(new Set(sids).size).toBe(sids.length);
  });

  it('allows exactly the actions of Requirements 7.12 and 8.5 plus kms:Decrypt', () => {
    expect([...new Set(allowedActions)].sort()).toEqual([...EXPECTED_ALLOWED_ACTIONS].sort());
  });

  it('names an action in more than one Allow only for the shared storage stack', () => {
    const repeated = allowedActions.filter((action, index) => allowedActions.indexOf(action) !== index);
    expect(repeated).toEqual(['cloudformation:DescribeStacks']);
    expect(bySid(statements, 'SharedStackRead').Action).toEqual(repeated);
  });

  it('covers every AWS action a registry operation declares, apart from sts:GetCallerIdentity', () => {
    const declared = new Set(OPERATIONS.flatMap((operation) => operation.aws));
    const allowed = new Set(allowedActions);
    const uncovered = [...declared].filter((action) => action !== 'sts:GetCallerIdentity' && !allowed.has(action));
    expect(uncovered).toEqual([]);
    // sts:GetCallerIdentity needs no Allow, and the NotAction deny keeps it usable
    expect(bySid(statements, 'DenyOutsideAllowlist').NotAction).toContain('sts:GetCallerIdentity');
  });

  it('has the named read statements of the design', () => {
    for (const sid of [
      'PipelineRead', 'BuildRead', 'LogsRead', 'StackRead', 'AlarmRead', 'DeployRead', 'LambdaRead',
      'SecretsRead', 'SecretsDecrypt', 'SelfSimulate'
    ]) {
      expect(bySid(statements, sid)?.Effect).toBe('Allow');
    }
  });

  it('scopes each action to names that start Prefix-ProjectId-StageId- and to the right service', () => {
    const scoped = ['PipelineRead', 'BuildRead', 'LogsRead', 'StackRead', 'AlarmRead', 'DeployRead', 'LambdaRead'];
    for (const sid of scoped) {
      const statement = bySid(statements, sid);
      const service = asArray(statement.Action)[0].split(':')[0];
      for (const action of asArray(statement.Action)) {
        expect(action.split(':')[0]).toBe(service);
      }
      for (const resource of asArray(statement.Resource)) {
        const text = resource['Fn::Sub'];
        expect(typeof text).toBe('string');
        expect(text).toContain('${Prefix}-${ProjectId}-${StageId}-');
        expect(text).toMatch(new RegExp(`^arn:\\$\\{AWS::Partition\\}:${service}:`));
        // >! The account and region come from the stack, never from a wildcard
        expect(text).not.toMatch(/arn:\$\{AWS::Partition\}:[a-z]+:\*/);
      }
    }
  });

  it('allows only DescribeStacks on the shared storage stack Prefix-ProjectId-storage', () => {
    const statement = bySid(statements, 'SharedStackRead');
    expect(statement.Effect).toBe('Allow');
    expect(statement.Action).toEqual(['cloudformation:DescribeStacks']);
    expect(asArray(statement.Resource).map((resource) => expand(resource))).toEqual(
      ['arn:aws:cloudformation:us-east-1:111111111111:stack/acme-myapp-storage/*']
    );
    // The storage stack name of every storage template in the naming table
    const storageNames = Object.values(NAMING_TABLE)
      .map((entry) => entry.names?.storageStack).filter((name) => name !== undefined);
    expect(storageNames.length).toBeGreaterThan(0);
    expect(new Set(storageNames)).toEqual(new Set(['${P}-${J}-storage']));
  });

  it('scopes ssm:GetParameter to parameters under /<SsmRoot>/', () => {
    const statement = bySid(statements, 'SecretsRead');
    expect(statement.Action).toEqual(['ssm:GetParameter']);
    expect(asArray(statement.Resource).map((resource) => expand(resource))).toEqual(
      ['arn:aws:ssm:us-east-1:111111111111:parameter/DEV/*']
    );
  });

  it('requires kms:ViaService = ssm.<region>.amazonaws.com for kms:Decrypt', () => {
    const statement = bySid(statements, 'SecretsDecrypt');
    expect(statement.Action).toEqual(['kms:Decrypt']);
    const condition = expand(statement.Condition);
    expect(condition.StringEquals).toEqual({ 'kms:ViaService': 'ssm.us-east-1.amazonaws.com' });
    expect(condition.StringLike).toEqual({
      'kms:EncryptionContext:PARAMETER_ARN': 'arn:aws:ssm:us-east-1:111111111111:parameter/DEV/*'
    });
  });

  it('scopes iam:SimulatePrincipalPolicy to the role itself', () => {
    const statement = bySid(statements, 'SelfSimulate');
    expect(statement.Action).toEqual(['iam:SimulatePrincipalPolicy']);
    expect(asArray(statement.Resource).map((resource) => expand(resource))).toEqual(
      ['arn:aws:iam::111111111111:role/acme-myapp-test-AgentReadOnly']
    );
    expect(expand(stageRoleOf(DOC).role.Properties.RoleName)).toBe('acme-myapp-test-AgentReadOnly');
  });

  it('uses "*" only for the actions without resource-level support and kms:Decrypt, each marked read-only', () => {
    const wildcardAllows = allows.filter((statement) => asArray(statement.Resource).includes('*'));
    expect(wildcardAllows.map((statement) => statement.Sid).sort()).toEqual(
      ['ReadWithoutResourceScope', 'SecretsDecrypt']
    );
    expect(asArray(bySid(statements, 'ReadWithoutResourceScope').Action).sort()).toEqual(
      ['cloudwatch:GetMetricStatistics', 'logs:DescribeLogGroups']
    );

    // Each `Resource: "*"` line needs a trailing comment, and the two Allow lines must say read-only.
    const lines = TEXT.split('\n');
    let sid = null;
    const found = [];
    for (const line of lines) {
      const sidMatch = line.match(/- Sid: (\w+)/);
      if (sidMatch) {
        sid = sidMatch[1];
      }
      if (/Resource: "\*"/.test(line)) {
        found.push({ sid, comment: (line.split('#')[1] ?? '').trim() });
      }
    }
    expect(found.map((item) => item.sid).sort()).toEqual([
      'DenyDeployedDecrypt', 'DenyOutsideAllowlist', 'DenyPathQueries', 'ReadWithoutResourceScope', 'SecretsDecrypt'
    ]);
    for (const item of found) {
      expect(item.comment).not.toBe('');
    }
    for (const item of found.filter((entry) => allows.some((statement) => statement.Sid === entry.sid))) {
      expect(item.comment).toContain('read-only');
    }
  });

  it('keeps the expanded AgentRead policy under the 10,240 character inline limit at the longest names', () => {
    const longest = {
      ...VARS, Prefix: 'abcdefgh', ProjectId: 'a'.repeat(26), StageId: 'a'.repeat(8),
      ProdStageIdPattern: 'p'.repeat(8), SsmRoot: 's'.repeat(40), 'AWS::Region': 'ap-southeast-4'
    };
    const document = expand(stageRoleOf(DOC).role.Properties.Policies[0].PolicyDocument, longest);
    expect(JSON.stringify(document).replace(/\s/g, '').length).toBeLessThan(10240);
  });
});

describe('stage role denies (Requirement 17.4)', () => {
  const statements = stageStatementsOf(DOC);

  it('has no missing deny of criterion 4', () => {
    expect(findMissingDenies(DOC)).toEqual([]);
  });

  it('names every allowed action plus sts:GetCallerIdentity in DenyOutsideAllowlist, and nothing else', () => {
    const statement = bySid(statements, 'DenyOutsideAllowlist');
    expect(statement.Effect).toBe('Deny');
    expect(statement.Action).toBeUndefined();
    expect(statement.Resource).toBe('*');
    const allowed = new Set(allowStatements(statements).flatMap((item) => asArray(item.Action)));
    expect([...statement.NotAction].sort()).toEqual([...allowed, 'sts:GetCallerIdentity'].sort());
    expect(new Set(statement.NotAction).size).toBe(statement.NotAction.length);
  });

  it('matches each prod-named resource of design Section 19 with one DenyProd pattern', () => {
    const patterns = asArray(expand(bySid(statements, 'DenyProd').Resource));
    const prodResources = {
      pipeline: 'arn:aws:codepipeline:us-east-1:111111111111:acme-myapp-prod-Pipeline',
      applicationStack: 'arn:aws:cloudformation:us-east-1:111111111111:stack/acme-myapp-prod-application/0a1b2c3d-0000-1111-2222-333344445555',
      pipelineStack: 'arn:aws:cloudformation:us-east-1:111111111111:stack/acme-myapp-prod-pipeline/0a1b2c3d-0000-1111-2222-333344445555',
      buildProject: 'arn:aws:codebuild:us-east-1:111111111111:project/acme-myapp-prod-Build',
      buildLogGroup: 'arn:aws:logs:us-east-1:111111111111:log-group:/aws/codebuild/acme-myapp-prod-Build',
      buildLogGroupStream: 'arn:aws:logs:us-east-1:111111111111:log-group:/aws/codebuild/acme-myapp-prod-Build:*',
      lambdaFunction: 'arn:aws:lambda:us-east-1:111111111111:function:acme-myapp-prod-ApiHandler',
      lambdaLogGroup: 'arn:aws:logs:us-east-1:111111111111:log-group:/aws/lambda/acme-myapp-prod-ApiHandler'
    };
    for (const [label, arn] of Object.entries(prodResources)) {
      const matched = patterns.filter((pattern) => iamMatches(pattern, arn));
      expect({ label, count: matched.length > 0 ? 1 : 0 }).toEqual({ label, count: 1 });
    }
  });

  it('does not match the same resources of the test and beta stages', () => {
    const patterns = asArray(expand(bySid(statements, 'DenyProd').Resource));
    for (const stage of ['test', 'beta']) {
      const arns = [
        `arn:aws:codepipeline:us-east-1:111111111111:acme-myapp-${stage}-Pipeline`,
        `arn:aws:cloudformation:us-east-1:111111111111:stack/acme-myapp-${stage}-application/0a1b2c3d`,
        `arn:aws:codebuild:us-east-1:111111111111:project/acme-myapp-${stage}-Build`,
        `arn:aws:logs:us-east-1:111111111111:log-group:/aws/lambda/acme-myapp-${stage}-ApiHandler`,
        `arn:aws:iam::111111111111:role/acme-myapp-${stage}-AgentReadOnly`,
        `arn:aws:ssm:us-east-1:111111111111:parameter/DEV/myapp/${stage}/key`
      ];
      for (const arn of arns) {
        expect(patterns.some((pattern) => iamMatches(pattern, arn))).toBe(false);
      }
    }
  });

  it('denies every action ("*") on those patterns', () => {
    const statement = bySid(statements, 'DenyProd');
    expect(statement).toMatchObject({ Effect: 'Deny', Action: '*' });
  });

  it('names the service in every DenyProd pattern, one pair for each service the allowlist leaves open', () => {
    // IAM rejects a resource ARN whose service segment is a wildcard
    // ("Resource vendor must be fully qualified and cannot contain regexes").
    const patterns = asArray(expand(bySid(statements, 'DenyProd').Resource));
    const services = patterns.map((pattern) => pattern.split(':')[2]);
    for (const service of services) {
      expect(service).toMatch(/^[a-z0-9-]+$/);
    }
    const openServices = new Set(
      asArray(bySid(statements, 'DenyOutsideAllowlist').NotAction)
        .map((action) => action.split(':')[0])
        .filter((service) => service !== 'sts')
    );
    expect([...new Set(services)].sort()).toEqual([...openServices].sort());
    for (const service of openServices) {
      expect(services.filter((item) => item === service)).toHaveLength(2);
    }
  });

  it('uses the ProdStageIdPattern parameter and the ProjectId in every DenyProd pattern', () => {
    const resources = asArray(bySid(statements, 'DenyProd').Resource).map((item) => item['Fn::Sub']);
    for (const text of resources) {
      expect(text).toContain('${ProjectId}-${ProdStageIdPattern}');
    }
  });

  it('denies ssm:GetParameter* on the four TEST and PROD patterns, in any partition and region', () => {
    const statement = bySid(statements, 'DenyDeployedParameters');
    expect(statement.Action).toBe('ssm:GetParameter*');
    const resources = asArray(expand(statement.Resource));
    expect(resources).toEqual(DEPLOYED_PATHS.map((path) => `arn:aws:ssm:*:*:${path}`));
    // The patterns match a deployed parameter and not one under the allowed root.
    const arn = (path) => `arn:aws:ssm:us-east-1:111111111111:${path}`;
    for (const path of ['parameter/TEST/app/key', 'parameter/PROD/app/key', 'parameter/x/TEST/key', 'parameter/x/PROD/key']) {
      expect(resources.some((pattern) => iamMatches(pattern, arn(path)))).toBe(true);
    }
    expect(resources.some((pattern) => iamMatches(pattern, arn('parameter/DEV/app/key')))).toBe(false);
  });

  it('denies ssm:GetParametersByPath for every resource', () => {
    const statement = bySid(statements, 'DenyPathQueries');
    expect(statement).toMatchObject({ Effect: 'Deny', Action: 'ssm:GetParametersByPath', Resource: '*' });
  });

  it('denies kms:Decrypt when the encryption context names a TEST or PROD parameter', () => {
    const statement = bySid(statements, 'DenyDeployedDecrypt');
    expect(statement).toMatchObject({ Effect: 'Deny', Action: 'kms:Decrypt', Resource: '*' });
    const patterns = statement.Condition.StringLike['kms:EncryptionContext:PARAMETER_ARN'];
    expect(patterns).toEqual(DEPLOYED_PATHS.map((path) => `arn:*:ssm:*:*:${path}`));
    const contextArn = (path) => `arn:aws:ssm:us-east-1:111111111111:${path}`;
    for (const path of ['parameter/TEST/app/key', 'parameter/PROD/app/key', 'parameter/x/TEST/key', 'parameter/x/PROD/key']) {
      expect(patterns.some((pattern) => iamMatches(pattern, contextArn(path)))).toBe(true);
    }
    expect(patterns.some((pattern) => iamMatches(pattern, contextArn('parameter/DEV/app/key')))).toBe(false);
  });

  it('places every Deny after every Allow (order is clearer to a reader, and the denies win either way)', () => {
    const effects = statements.map((statement) => statement.Effect);
    expect(effects.lastIndexOf('Allow')).toBeLessThan(effects.indexOf('Deny'));
  });
});

describe('resource ARNs IAM accepts', () => {
  it('names the service (vendor) in every Resource ARN of every policy statement', () => {
    // IAM rejects "arn:<partition>:*:..." with "Resource vendor must be fully qualified and cannot
    // contain regexes". Condition values are not resource ARNs and are not checked here.
    const statements = [...stageStatementsOf(DOC), ...gitStatementsOf(DOC)];
    const arns = statements.flatMap((statement) => asArray(expand(statement.Resource ?? [])))
      .filter((resource) => resource !== '*');
    expect(arns.length).toBeGreaterThan(0);
    for (const arn of arns) {
      const [scheme, partition, service] = arn.split(':');
      expect({ arn, scheme, partition }).toEqual({ arn, scheme: 'arn', partition: 'aws' });
      expect({ arn, isNamed: /^[a-z0-9-]+$/.test(service ?? '') }).toEqual({ arn, isNamed: true });
    }
  });

  it('starts the resource of every iam ARN with an IAM resource type and leaves the region empty', () => {
    // IAM rejects an iam resource that does not start with a type: "IAM resource path must either
    // be "*", root, or start with user/, ..., role/, ...".
    const IAM_TYPES = /^(user|federated-user|role|group|instance-profile|mfa|server-certificate|policy|sms-mfa|saml-provider|oidc-provider)\//;
    const statements = [...stageStatementsOf(DOC), ...gitStatementsOf(DOC)];
    const iamArns = statements.flatMap((statement) => asArray(expand(statement.Resource ?? [])))
      .filter((resource) => resource.startsWith('arn:aws:iam:'));
    expect(iamArns.length).toBeGreaterThan(0);
    for (const arn of iamArns) {
      const [, , , region, , ...rest] = arn.split(':');
      const resource = rest.join(':');
      expect({ arn, region, isTyped: resource === '*' || resource === 'root' || IAM_TYPES.test(resource) })
        .toEqual({ arn, region: '', isTyped: true });
    }
  });
});

describe('no AWS managed policy (Requirement 17.5)', () => {
  it('has no ManagedPolicyArns and no arn:aws:iam::aws:policy reference', () => {
    const serialized = JSON.stringify(DOC);
    expect(serialized).not.toContain('ManagedPolicyArns');
    expect(serialized).not.toContain('iam::aws:policy');
    expect(TEXT).not.toMatch(/AWS::IAM::ManagedPolicy/);
  });

  it('has only inline policies on its roles', () => {
    const roles = [stageRoleOf(DOC).role, DOC.Resources.AgentGitRole];
    for (const role of roles) {
      expect(role.Type).toBe('AWS::IAM::Role');
      expect(role.Properties.Policies).toHaveLength(1);
    }
  });
});

describe('git role (Requirement 17.6 and 17.7)', () => {
  const role = DOC.Resources.AgentGitRole;
  const statements = gitStatementsOf(DOC);

  it('exists only when SourceType is codecommit', () => {
    expect(role.Condition).toBe('IsCodeCommit');
    expect(DOC.Conditions.IsCodeCommit).toEqual({ 'Fn::Equals': [{ Ref: 'SourceType' }, 'codecommit'] });
    expect(Object.keys(DOC.Resources).filter((key) => key !== 'AgentGitRole')).toEqual(['Fn::ForEach::AgentRoles']);
  });

  it('is named Prefix-ProjectId-AgentGit and has the same trust as the stage roles', () => {
    expect(expand(role.Properties.RoleName)).toBe('acme-myapp-AgentGit');
    expect(role.Properties.AssumeRolePolicyDocument).toEqual(
      stageRoleOf(DOC).role.Properties.AssumeRolePolicyDocument
    );
  });

  it('allows only GitPull and GitPush on the repository', () => {
    const allows = allowStatements(statements);
    expect(allows).toHaveLength(1);
    expect([...allows[0].Action].sort()).toEqual(['codecommit:GitPull', 'codecommit:GitPush']);
    expect(allows[0].Resource.map((resource) => expand(resource))).toEqual(
      ['arn:aws:codecommit:us-east-1:111111111111:myrepo']
    );
  });

  it('denies GitPush unless every reference is dev, test, or beta, including pushes with no reference', () => {
    const denies = denyStatements(statements);
    expect(denies).toHaveLength(1);
    const deny = denies[0];
    expect(deny.Sid).toBe('DenyOtherBranches');
    expect(deny.Action).toEqual(['codecommit:GitPush']);
    expect(deny.Resource.map((resource) => expand(resource))).toEqual(
      ['arn:aws:codecommit:us-east-1:111111111111:myrepo']
    );
    expect(deny.Condition).toEqual({
      StringNotEqualsIfExists: {
        'codecommit:References': ['refs/heads/dev', 'refs/heads/test', 'refs/heads/beta']
      },
      Null: { 'codecommit:References': 'false' }
    });
  });

  it('keeps main out of the branch allowlist', () => {
    const references = denyStatements(statements)[0].Condition.StringNotEqualsIfExists['codecommit:References'];
    expect(references).not.toContain('refs/heads/main');
    expect(references.every((reference) => /^refs\/heads\/(dev|test|beta)$/.test(reference))).toBe(true);
  });

  it('keeps wildcards out of RepositoryName', () => {
    const pattern = new RegExp(DOC.Parameters.RepositoryName.AllowedPattern);
    expect(pattern.test('my-repo_1.git')).toBe(true);
    expect(pattern.test('')).toBe(true);
    for (const bad of ['*', 'repo*', 'a/b', 'a b', 'a:b']) {
      expect(pattern.test(bad)).toBe(false);
    }
  });
});

describe('outputs (Requirement 17.8)', () => {
  it('outputs the ARN of each stage role by a loop over AgentStageIds', () => {
    const [identifier, collection, body] = DOC.Outputs['Fn::ForEach::AgentRoleArns'];
    expect(identifier).toBe('StageId');
    expect(collection).toEqual({ Ref: 'AgentStageIds' });
    const [key] = Object.keys(body);
    expect(key).toContain('&{StageId}');
    expect(expand(body[key].Value)).toBe('arn:aws:iam::111111111111:role/acme-myapp-test-AgentReadOnly');
  });

  it('outputs the AgentGit role ARN only for codecommit', () => {
    expect(DOC.Outputs.AgentGitRoleArn.Condition).toBe('IsCodeCommit');
    expect(DOC.Outputs.AgentGitRoleArn.Value).toEqual({ 'Fn::GetAtt': ['AgentGitRole', 'Arn'] });
  });
});

describe('SEC-REQ-17.8: least privilege checker', () => {
  it('finds no violation in the template', () => {
    expect(findAllowViolations(DOC)).toEqual([]);
  });

  it('flags "*", a service-wide action, and a write verb added to an Allow', () => {
    for (const action of ['*', 's3:*', 'ssm:*', 'ssm:PutParameter', 'codepipeline:StartPipelineExecution',
      'lambda:InvokeFunction', 'cloudformation:DeleteStack', 'iam:PassRole', 'sts:AssumeRole', 'codecommit:GitPush']) {
      const copy = structuredClone(DOC);
      bySid(stageStatementsOf(copy), 'SecretsRead').Action.push(action);
      expect({ action, found: findAllowViolations(copy).length > 0 }).toEqual({ action, found: true });
    }
  });

  it('flags a service-wide action in the git role and an Allow with NotAction', () => {
    const git = structuredClone(DOC);
    allowStatements(gitStatementsOf(git))[0].Action.push('codecommit:*');
    expect(findAllowViolations(git).length).toBeGreaterThan(0);

    const notAction = structuredClone(DOC);
    const statement = bySid(stageStatementsOf(notAction), 'LambdaRead');
    delete statement.Action;
    statement.NotAction = ['iam:*'];
    expect(findAllowViolations(notAction).length).toBeGreaterThan(0);
  });

  it('flags kms:Decrypt that lacks ViaService or the encryption context', () => {
    const noVia = structuredClone(DOC);
    delete bySid(stageStatementsOf(noVia), 'SecretsDecrypt').Condition.StringEquals;
    expect(findAllowViolations(noVia).join('\n')).toContain('kms:Decrypt');

    const noContext = structuredClone(DOC);
    delete bySid(stageStatementsOf(noContext), 'SecretsDecrypt').Condition.StringLike;
    expect(findAllowViolations(noContext).join('\n')).toContain('kms:Decrypt');
  });

  it('flags each missing deny of criterion 4', () => {
    const cases = [
      ['DenyOutsideAllowlist', 'NotAction deny'],
      ['DenyProd', 'prod-named'],
      ['DenyDeployedParameters', 'ssm:GetParameter*'],
      ['DenyPathQueries', 'GetParametersByPath'],
      ['DenyDeployedDecrypt', 'kms:Decrypt']
    ];
    for (const [sid, fragment] of cases) {
      const copy = structuredClone(DOC);
      const policy = stageRoleOf(copy).role.Properties.Policies[0].PolicyDocument;
      policy.Statement = policy.Statement.filter((statement) => statement.Sid !== sid);
      expect({ sid, found: findMissingDenies(copy).join('\n').includes(fragment) }).toEqual({ sid, found: true });
    }
  });

  it('flags a deny list that lost one TEST or PROD pattern, or an allowed action missing from NotAction', () => {
    const parameters = structuredClone(DOC);
    bySid(stageStatementsOf(parameters), 'DenyDeployedParameters').Resource.pop();
    expect(findMissingDenies(parameters).length).toBeGreaterThan(0);

    const decrypt = structuredClone(DOC);
    bySid(stageStatementsOf(decrypt), 'DenyDeployedDecrypt')
      .Condition.StringLike['kms:EncryptionContext:PARAMETER_ARN'].pop();
    expect(findMissingDenies(decrypt).length).toBeGreaterThan(0);

    const notAction = structuredClone(DOC);
    bySid(stageStatementsOf(notAction), 'DenyOutsideAllowlist').NotAction.pop();
    expect(findMissingDenies(notAction).length).toBeGreaterThan(0);
  });
});

describe('agent-access.yml properties', () => {
  const NAME_PART = (min, max) => fc.stringMatching(new RegExp(`^[a-z][a-z0-9]{${min},${max}}$`));
  const prodPatterns = asArray(expand(bySid(stageStatementsOf(DOC), 'DenyProd').Resource, {
    ...VARS, ProjectId: '@@J@@'
  }));

  // The DenyProd patterns, for any ProjectId, as templates over the ProjectId.
  const patternsFor = (projectId) => prodPatterns.map((pattern) => pattern.replace('@@J@@', projectId));

  it('P-agent-1: for any Prefix and ProjectId, every prod-named resource shape matches a DenyProd pattern', () => {
    const shapes = [
      (n) => `arn:aws:codepipeline:us-east-1:111111111111:${n}-Pipeline`,
      (n) => `arn:aws:cloudformation:eu-west-2:111111111111:stack/${n}-application/0a1b2c3d`,
      (n) => `arn:aws:codebuild:us-east-1:111111111111:project/${n}-Build`,
      (n) => `arn:aws:logs:us-east-1:111111111111:log-group:/aws/codebuild/${n}-Build`,
      (n) => `arn:aws:lambda:us-east-1:111111111111:function:${n}-Fn`
    ];
    fc.assert(
      fc.property(NAME_PART(1, 6), NAME_PART(1, 20), (prefix, projectId) => {
        const name = `${prefix}-${projectId}-prod`;
        return shapes.every((shape) => patternsFor(projectId).some((pattern) => iamMatches(pattern, shape(name))));
      }),
      fcOptions()
    );
  });

  it('P-agent-2: for any Prefix, ProjectId, and a non-prod StageId, no stage resource matches DenyProd', () => {
    fc.assert(
      fc.property(NAME_PART(1, 6), NAME_PART(1, 20), NAME_PART(0, 6), (prefix, projectId, stage) => {
        fc.pre(!`${prefix}-${projectId}-${stage}-`.includes(`${projectId}-prod`));
        const name = `${prefix}-${projectId}-${stage}`;
        const arns = [
          `arn:aws:codepipeline:us-east-1:111111111111:${name}-Pipeline`,
          `arn:aws:cloudformation:us-east-1:111111111111:stack/${name}-application/0a1b2c3d`,
          `arn:aws:logs:us-east-1:111111111111:log-group:/aws/lambda/${name}-Fn`
        ];
        return arns.every((arn) => !patternsFor(projectId).some((pattern) => iamMatches(pattern, arn)));
      }),
      fcOptions()
    );
  });

  it('P-agent-3: the Sub strings of every stage-scoped Allow expand to names under the stage and nothing wider', () => {
    fc.assert(
      fc.property(NAME_PART(1, 6), NAME_PART(1, 20), NAME_PART(1, 6), (prefix, projectId, stage) => {
        const vars = { ...VARS, Prefix: prefix, ProjectId: projectId, StageId: stage };
        const scoped = ['PipelineRead', 'BuildRead', 'LogsRead', 'StackRead', 'AlarmRead', 'DeployRead', 'LambdaRead'];
        return scoped.every((sid) => asArray(expand(bySid(stageStatementsOf(DOC), sid).Resource, vars)).every(
          (arn) => arn.includes(`${prefix}-${projectId}-${stage}-`) && !/^arn:aws:[a-z]+:\*/.test(arn)
        ));
      }),
      fcOptions()
    );
  });
});
