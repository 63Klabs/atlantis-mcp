/**
 * Architecture Tests for the S3 access of the Read function
 *
 * Reads template.yml and config/settings.js offline and checks what cannot be
 * simulated without deploying: the scoped S3 statements of
 * `ReadLambdaExecutionRole` and the `AtlantisS3Buckets` parameter that feeds
 * them. The ARNs are built with !If, !Split, !Sub, and !Join, so the test
 * evaluates them with a small resolver for a sample list, the empty default,
 * and an empty list.
 *
 * The test only reads files. It needs no network or AWS access, spawns no
 * process, and parses settings.js as text instead of requiring it (requiring
 * it would construct CachedSsmParameter).
 *
 * Spec: .kiro/specs/0-0-8-check-bucket-access-tag/
 *   design.md component 4.6, component 3 (template)
 * Requirements: 11.4, 11.4.1 (this test); 7.1 to 7.4, 8.1 to 8.4 (template)
 *
 * Assertions:
 *   A1  AtlantisS3Buckets: CommaDelimitedList, Default "", exact AllowedPattern, description names enforcement and s3:GetBucketTagging
 *   A2  HasAtlantisS3Buckets is !Not [!Equals [!Join ['', !Ref AtlantisS3Buckets], '']]
 *   A3  S3ReadOnlyAccess is gone; the s3: statements are exactly S3ReadOnlyBucketAccess and S3ReadOnlyObjectAccess, plain Allow
 *   A4  The two statements grant exactly the five actions of Requirement 8.1
 *   A5  Resource resolves to the expected bucket and object ARNs for a sample list, the empty default, and an empty list
 *   A6  No S3 resource, resolved or literal, is a bare wildcard or a wildcard over all buckets or all objects
 *   A7  The template's fallback bucket equals the settings.js default
 *
 * @module tests/unit/architecture/s3-read-access
 */

'use strict';

const { describe, it, expect, beforeAll } = require('@jest/globals');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

// application-infrastructure/ is six levels above this file:
// architecture -> unit -> tests -> read-function -> lambda -> src -> application-infrastructure
const INFRA_ROOT = path.resolve(__dirname, '../../../../../..');
const TEMPLATE_PATH = path.join(INFRA_ROOT, 'template.yml');
// read-function/ is three levels above this file
const SETTINGS_PATH = path.resolve(__dirname, '../../../config/settings.js');

const READ_ROLE = 'ReadLambdaExecutionRole';
const READ_POLICY_NAME = 'ReadLambdaResourceAccessPolicies';
const PARAMETER = 'AtlantisS3Buckets';
const CONDITION = 'HasAtlantisS3Buckets';

const OLD_SID = 'S3ReadOnlyAccess';
const BUCKET_SID = 'S3ReadOnlyBucketAccess';
const OBJECT_SID = 'S3ReadOnlyObjectAccess';

const BUCKET_ACTIONS = Object.freeze(['s3:GetBucketTagging', 's3:ListBucket', 's3:ListBucketVersions']);
const OBJECT_ACTIONS = Object.freeze(['s3:GetObject', 's3:GetObjectVersion']);

const ALLOWED_PATTERN = '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$|^$';

// CloudFormation short-form tags the parser must tolerate.
const CFN_TAGS = Object.freeze([
  'Ref', 'Sub', 'If', 'GetAtt', 'Equals', 'Not', 'FindInMap', 'Join',
  'Condition', 'And', 'Or', 'Select', 'Split', 'Base64', 'ImportValue'
]);

/**
 * Build a js-yaml schema that accepts CloudFormation short-form tags
 * (!Ref, !Sub, ...) as scalar, sequence, or mapping.
 *
 * Copied from users-table-access.test.js (same directory). A tagged value is
 * wrapped as { '!Tag': data } so `!Ref X` can be told apart from the string 'X'.
 *
 * @private
 * @returns {yaml.Schema} The default schema extended with one type per tag and kind
 */
function buildCfnSchema() {
  const types = [];
  CFN_TAGS.forEach(tag => {
    ['scalar', 'sequence', 'mapping'].forEach(kind => {
      types.push(new yaml.Type(`!${tag}`, { kind, construct: data => ({ [`!${tag}`]: data }) }));
    });
  });
  return yaml.DEFAULT_SCHEMA.extend(types);
}

/**
 * Read and parse template.yml, tolerating CloudFormation short-form tags.
 *
 * @private
 * @param {string} filePath - Absolute path of the template
 * @returns {Object} The parsed document
 * @throws {Error} When the file does not exist, so a moved file cannot make the test pass vacuously
 */
function loadTemplate(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Required file not found: ${filePath}\n` +
      `Expected application-infrastructure/ at ${INFRA_ROOT}. ` +
      'If this test or the template moved, update the path resolution in ' +
      's3-read-access.test.js.'
    );
  }
  return yaml.load(fs.readFileSync(filePath, 'utf8'), { schema: buildCfnSchema() });
}

/**
 * Return a value as an array.
 *
 * @private
 * @param {*} value - A string, an array, or undefined
 * @returns {Array} The value as an array
 */
function toArray(value) {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * Return a copy of a list sorted, so action lists compare without caring about order.
 *
 * @private
 * @param {Array.<string>} list - Values to sort
 * @returns {Array.<string>} Sorted copy
 */
function sorted(list) {
  return toArray(list).slice().sort();
}

/**
 * Return the statements of the Read function's resource access policy.
 *
 * @private
 * @param {Object} template - Parsed template
 * @returns {Array.<Object>} The policy statements
 * @throws {Error} When the role or the policy is missing
 */
function readRoleStatements(template) {
  const role = template.Resources && template.Resources[READ_ROLE];
  if (!role) {
    throw new Error(`${READ_ROLE} not found in template.yml; the role was renamed or removed.`);
  }
  const policies = (role.Properties && role.Properties.Policies) || [];
  const policy = policies.find(p => p.PolicyName === READ_POLICY_NAME);
  if (!policy) {
    throw new Error(`${READ_ROLE} has no inline policy named ${READ_POLICY_NAME}.`);
  }
  return policy.PolicyDocument.Statement;
}

/**
 * Return the statement with a Sid, or fail with the reason it is missing.
 *
 * @private
 * @param {Array.<Object>} statements - Statements of the role policy
 * @param {string} sid - Statement id to find
 * @returns {Object} The statement
 * @throws {Error} When no statement has the Sid, listing the Sids found
 */
function requireStatement(statements, sid) {
  const statement = statements.find(s => s.Sid === sid);
  if (!statement) {
    const found = statements.map(s => s.Sid).join(', ');
    throw new Error(`Statement ${sid} is missing from ${READ_ROLE}. Statements found: ${found}.`);
  }
  return statement;
}

/**
 * Return true when a statement grants any action of the s3 service.
 *
 * @private
 * @param {Object} statement - A policy statement
 * @returns {boolean} True when an Action or NotAction names s3: or a bare wildcard
 */
function hasS3Action(statement) {
  return [...toArray(statement.Action), ...toArray(statement.NotAction)]
    .some(a => typeof a === 'string' && (a === '*' || a.toLowerCase().startsWith('s3:')));
}

/**
 * Return the single tag key of a parsed CloudFormation tagged value.
 *
 * @private
 * @param {*} node - Parsed node
 * @returns {string|null} The tag such as '!Join', or null when node is not a tagged value
 */
function tagOf(node) {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    const keys = Object.keys(node);
    if (keys.length === 1 && keys[0].startsWith('!')) {
      return keys[0];
    }
  }
  return null;
}

/**
 * Evaluate a parsed template node for a set of parameter values.
 *
 * Supports !Ref (parameters and !Sub variables), !Join, !Sub (string form and
 * two-element form, ${Name} only), !Split, !If, !Not, !Equals, and !Condition.
 * Any other tag, any ${AWS::...} pseudo parameter, and any unknown name throws,
 * so a template change this resolver does not understand fails the test
 * instead of passing it.
 *
 * @private
 * @param {*} node - Parsed node
 * @param {{params: Object, conditions: Object, vars: Object}} env - Parameter values (a list for AtlantisS3Buckets), template Conditions, and !Sub variables in scope
 * @returns {*} The evaluated value: string, boolean, or array
 * @throws {Error} For anything the resolver does not support
 */
function resolve(node, env) {
  if (typeof node === 'string' || typeof node === 'boolean') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map(item => resolve(item, env));
  }
  const tag = tagOf(node);
  if (tag === null) {
    throw new Error(`Unsupported node in resolver: ${JSON.stringify(node)}`);
  }
  const arg = node[tag];

  switch (tag) {
    case '!Ref': {
      if (Object.prototype.hasOwnProperty.call(env.vars, arg)) {
        return env.vars[arg];
      }
      if (Object.prototype.hasOwnProperty.call(env.params, arg)) {
        return env.params[arg];
      }
      throw new Error(`!Ref ${arg} is not a parameter or a !Sub variable in scope`);
    }
    case '!Join': {
      const [separator, list] = arg;
      const values = resolve(list, env);
      if (!Array.isArray(values)) {
        throw new Error('!Join needs a list as its second element');
      }
      return values.join(resolve(separator, env));
    }
    case '!Split': {
      const [delimiter, source] = arg;
      return String(resolve(source, env)).split(resolve(delimiter, env));
    }
    case '!Sub': {
      const [template, variables] = typeof arg === 'string' ? [arg, {}] : arg;
      const scope = { ...env, vars: { ...env.vars } };
      Object.keys(variables || {}).forEach(name => {
        scope.vars[name] = resolve(variables[name], env);
      });
      return template.replace(/\$\{([^}]*)\}/g, (match, name) => {
        if (name.startsWith('AWS::') || name.startsWith('!')) {
          throw new Error(`!Sub placeholder ${match} is not supported by the resolver`);
        }
        if (!Object.prototype.hasOwnProperty.call(scope.vars, name)) {
          throw new Error(`!Sub placeholder ${match} has no variable`);
        }
        return scope.vars[name];
      });
    }
    case '!If': {
      const [conditionName, whenTrue, whenFalse] = arg;
      return resolve(evaluateCondition(conditionName, env) ? whenTrue : whenFalse, env);
    }
    case '!Not': {
      return !resolve(arg[0], env);
    }
    case '!Equals': {
      const [left, right] = arg;
      return JSON.stringify(resolve(left, env)) === JSON.stringify(resolve(right, env));
    }
    case '!Condition': {
      return evaluateCondition(arg, env);
    }
    default:
      throw new Error(`Tag ${tag} is not supported by the resolver`);
  }
}

/**
 * Evaluate a named template condition.
 *
 * @private
 * @param {string} name - Condition name in the template's Conditions section
 * @param {Object} env - Resolver environment
 * @returns {boolean} The condition's value
 * @throws {Error} When the condition does not exist
 */
function evaluateCondition(name, env) {
  if (!Object.prototype.hasOwnProperty.call(env.conditions, name)) {
    throw new Error(`Condition ${name} is not defined in template.yml`);
  }
  return resolve(env.conditions[name], env);
}

/**
 * Resolve the Resource of a statement for one value of AtlantisS3Buckets.
 *
 * @private
 * @param {Object} template - Parsed template
 * @param {Object} statement - Policy statement
 * @param {Array.<string>} buckets - Value CloudFormation passes for the CommaDelimitedList parameter
 * @returns {Array.<string>} The resolved resource ARNs
 */
function resolveResource(template, statement, buckets) {
  const env = { params: { [PARAMETER]: buckets }, conditions: template.Conditions, vars: {} };
  return toArray(resolve(statement.Resource, env));
}

/**
 * Collect every string found anywhere in a parsed node, including tag arguments.
 *
 * @private
 * @param {*} node - Parsed node
 * @param {Array.<string>} [found=[]] - Accumulator
 * @returns {Array.<string>} All strings
 */
function collectStrings(node, found = []) {
  if (typeof node === 'string') {
    found.push(node);
  } else if (Array.isArray(node)) {
    node.forEach(item => collectStrings(item, found));
  } else if (node && typeof node === 'object') {
    Object.values(node).forEach(value => collectStrings(value, found));
  }
  return found;
}

/**
 * Return true when an S3 resource string is a wildcard over buckets or objects.
 *
 * @private
 * @param {string} resource - Resource ARN or fragment
 * @returns {boolean} True for `*`, or a value ending in `:::*` or `:::*` plus `/*`
 */
function isWildcardResource(resource) {
  return resource === '*' || resource.endsWith(':::*') || resource.endsWith(':::*/*');
}

/**
 * Read the default bucket list of config/settings.js as text.
 *
 * @private
 * @param {string} filePath - Absolute path of settings.js
 * @returns {Array.<string>} The quoted names in the default array of parseCommaSeparated('ATLANTIS_S3_BUCKETS', [...])
 * @throws {Error} When the call is missing, so a rewritten settings.js cannot make the test pass vacuously
 */
function readSettingsDefaultBuckets(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required file not found: ${filePath}`);
  }
  const text = fs.readFileSync(filePath, 'utf8');
  const call = /parseCommaSeparated\(\s*'ATLANTIS_S3_BUCKETS'\s*,\s*\[([^\]]*)\]\s*\)/.exec(text);
  if (!call) {
    throw new Error(
      "settings.js has no parseCommaSeparated('ATLANTIS_S3_BUCKETS', [...]) call; " +
      'update s3-read-access.test.js to read the new default.'
    );
  }
  const names = [];
  const quoted = /(['"])([^'"]*)\1/g;
  let match = quoted.exec(call[1]);
  while (match !== null) {
    names.push(match[2]);
    match = quoted.exec(call[1]);
  }
  return names;
}

describe('Architecture: S3 access of the Read function', () => {
  let template;
  let statements;
  let bucketStatement;
  let objectStatement;

  beforeAll(() => {
    // >! Fails with a clear message if the template is missing
    template = loadTemplate(TEMPLATE_PATH);
    statements = readRoleStatements(template);
    bucketStatement = requireStatement(statements, BUCKET_SID);
    objectStatement = requireStatement(statements, OBJECT_SID);
  });

  it('A1: AtlantisS3Buckets is a CommaDelimitedList with an empty default, the exact pattern, and a description that states the enforcement', () => {
    const parameter = template.Parameters[PARAMETER];

    expect(parameter).toBeDefined();
    expect(parameter.Type).toBe('CommaDelimitedList');
    expect(parameter.Default).toBe('');
    expect(parameter.AllowedPattern).toBe(ALLOWED_PATTERN);
    expect(parameter.Description).toContain('enforced');
    expect(parameter.Description).toContain('s3:GetBucketTagging');
  });

  it('A2: HasAtlantisS3Buckets is true unless the joined list is empty', () => {
    expect(template.Conditions[CONDITION]).toEqual({
      '!Not': [{ '!Equals': [{ '!Join': ['', { '!Ref': PARAMETER }] }, ''] }]
    });
  });

  it('A3: the wide S3ReadOnlyAccess statement is gone and only the two scoped S3 statements remain, plain Allow', () => {
    expect(statements.map(s => s.Sid)).not.toContain(OLD_SID);

    const s3Sids = statements.filter(hasS3Action).map(s => s.Sid).sort();
    expect(s3Sids).toEqual([BUCKET_SID, OBJECT_SID]);

    [bucketStatement, objectStatement].forEach(statement => {
      expect(statement.Effect).toBe('Allow');
      expect(statement).not.toHaveProperty('NotAction');
      expect(statement).not.toHaveProperty('NotResource');
      expect(statement).not.toHaveProperty('Condition');
    });
  });

  it('A4: the statements grant exactly the five actions of Requirement 8.1 and nothing else', () => {
    expect(sorted(bucketStatement.Action)).toEqual(BUCKET_ACTIONS.slice());
    expect(sorted(objectStatement.Action)).toEqual(OBJECT_ACTIONS.slice());
  });

  it('A5: Resource resolves to bucket and object ARNs for a sample list, and to 63klabs for the empty list', () => {
    const sample = ['bucket-a', 'bucket.b-2'];

    expect(resolveResource(template, bucketStatement, sample))
      .toEqual(['arn:aws:s3:::bucket-a', 'arn:aws:s3:::bucket.b-2']);
    expect(resolveResource(template, objectStatement, sample))
      .toEqual(['arn:aws:s3:::bucket-a/*', 'arn:aws:s3:::bucket.b-2/*']);

    // A single bucket, and the empty default as CloudFormation passes it ([''])
    expect(resolveResource(template, bucketStatement, ['bucket-a'])).toEqual(['arn:aws:s3:::bucket-a']);
    expect(resolveResource(template, objectStatement, ['bucket-a'])).toEqual(['arn:aws:s3:::bucket-a/*']);

    [[''], []].forEach(empty => {
      expect(resolveResource(template, bucketStatement, empty)).toEqual(['arn:aws:s3:::63klabs']);
      expect(resolveResource(template, objectStatement, empty)).toEqual(['arn:aws:s3:::63klabs/*']);
    });
  });

  it('A6: no S3 resource is a wildcard, resolved or written literally in the template', () => {
    [bucketStatement, objectStatement].forEach(statement => {
      const literals = collectStrings(statement.Resource);
      expect(literals.filter(isWildcardResource)).toEqual([]);

      [['bucket-a', 'bucket.b-2'], [''], []].forEach(list => {
        const resolved = resolveResource(template, statement, list);
        expect(resolved.length).toBeGreaterThan(0);
        expect(resolved.filter(isWildcardResource)).toEqual([]);
        resolved.forEach(arn => expect(arn.startsWith('arn:aws:s3:::')).toBe(true));
      });
    });

    // Bucket ARNs name a bucket only; object ARNs end in /* after a bucket name
    expect(resolveResource(template, bucketStatement, ['bucket-a']).some(arn => arn.endsWith('/*'))).toBe(false);
    expect(resolveResource(template, objectStatement, ['bucket-a']).every(arn => arn.endsWith('/*'))).toBe(true);
  });

  it('A7: the fallback bucket in the template equals the default of config/settings.js', () => {
    const defaults = readSettingsDefaultBuckets(SETTINGS_PATH);
    expect(defaults).toHaveLength(1);

    expect(resolveResource(template, bucketStatement, [''])).toEqual([`arn:aws:s3:::${defaults[0]}`]);
    expect(resolveResource(template, objectStatement, [''])).toEqual([`arn:aws:s3:::${defaults[0]}/*`]);
  });
});
