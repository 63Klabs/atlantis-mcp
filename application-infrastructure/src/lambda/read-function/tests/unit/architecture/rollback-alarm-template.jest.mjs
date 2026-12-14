/**
 * Architecture test for the Read function's rollback alarm wiring in template.yml
 *
 * During a PROD shift (beta and prod alike), CodeDeploy rolls the Read function back on the
 * errors of the version being deployed. This test reads template.yml and fails when the
 * Version alarm, its conditions, or DeploymentPreference.Alarms drift:
 *
 *   A1  ReadLambdaVersionErrorsAlarm exists and counts AWS/Lambda Errors (Sum)
 *   A2  Its dimensions are exactly FunctionName, Resource (<fn>:<AutoPublishAlias>), ExecutedVersion
 *   A3  Period 60, 1 of 1, > 0, TreatMissingData notBreaching
 *   A4  Exists in TEST and PROD (IsNotDevelopment); actions only in PROD (CreateAlarms)
 *   A5  DeploymentPreference.Alarms lists only the Version alarm in PROD and none otherwise
 *   A6  ReadLambdaErrorsAlarm still exists for email and the dashboard
 *   A7  Every condition used reads DeployEnvironment only, never StageId or another parameter
 *
 * >! With TreatMissingData notBreaching, an alarm whose dimensions match no published metric
 * >! stays OK forever and never stops a deploy. Nothing else would show that mistake.
 *
 * Reads template.yml only. No network, no AWS, no child process.
 *
 * Spec: .kiro/specs/0-0-8-version-scoped-rollback-alarms/ (design.md, component 3)
 * Requirements: 1, 2, 3
 *
 * @module tests/unit/architecture/rollback-alarm-template
 */
import { describe, it, expect, beforeAll } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

// application-infrastructure/ is six levels above this file:
// architecture -> unit -> tests -> read-function -> lambda -> src -> application-infrastructure
const HERE = path.dirname(fileURLToPath(import.meta.url));
const INFRA_ROOT = path.resolve(HERE, '../../../../../..');
const TEMPLATE_PATH = path.join(INFRA_ROOT, 'template.yml');

const VERSION_ALARM = 'ReadLambdaVersionErrorsAlarm';
const FUNCTION_WIDE_ALARM = 'ReadLambdaErrorsAlarm';
const TOPIC = 'ReadLambdaErrorAlarmNotification';
const FUNCTION = 'ReadLambdaFunction';
const ENVIRONMENT_PARAMETER = 'DeployEnvironment';
const NO_VALUE = Object.freeze({ Ref: 'AWS::NoValue' });

// CloudFormation short-form tags and the long-form key each one stands for.
const CFN_TAGS = Object.freeze({
  Ref: 'Ref',
  Sub: 'Fn::Sub',
  If: 'Fn::If',
  GetAtt: 'Fn::GetAtt',
  Equals: 'Fn::Equals',
  Not: 'Fn::Not',
  FindInMap: 'Fn::FindInMap',
  Join: 'Fn::Join',
  Condition: 'Condition',
  And: 'Fn::And',
  Or: 'Fn::Or',
  Select: 'Fn::Select',
  Split: 'Fn::Split',
  Base64: 'Fn::Base64',
  ImportValue: 'Fn::ImportValue'
});

/**
 * Build a js-yaml schema that turns each CloudFormation short-form tag into its long-form
 * object, so `!If [a, b, c]` becomes `{ 'Fn::If': [a, b, c] }` and `!Ref X` becomes `{ Ref: 'X' }`.
 * Unlike a pass-through schema, this keeps the intrinsic function, which this test asserts on.
 *
 * @private
 * @returns {yaml.Schema} The default schema extended with one type per tag and kind
 * @example
 * const schema = buildCfnSchema();
 * yaml.load('Value: !Ref Table', { schema }); // { Value: { Ref: 'Table' } }
 */
function buildCfnSchema() {
  const types = [];
  Object.keys(CFN_TAGS).forEach(tag => {
    ['scalar', 'sequence', 'mapping'].forEach(kind => {
      types.push(new yaml.Type(`!${tag}`, {
        kind,
        // >! GetAtt written as "Resource.Attribute" is a string in short form and a list in long form
        construct: data => ({ [CFN_TAGS[tag]]: data })
      }));
    });
  });
  return yaml.DEFAULT_SCHEMA.extend(types);
}

/**
 * Read and parse template.yml, keeping CloudFormation intrinsic functions as long-form objects.
 *
 * @private
 * @param {string} filePath - Absolute path of the YAML file
 * @returns {Object} The parsed document
 * @throws {Error} When the file does not exist, so a moved file cannot make the test pass vacuously
 * @example
 * const template = loadTemplate(TEMPLATE_PATH);
 * console.log(Object.keys(template.Resources).length > 0);
 */
function loadTemplate(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Required file not found: ${filePath}\n` +
      `Expected application-infrastructure/ at ${INFRA_ROOT}. ` +
      'If this test or the template file moved, update the path resolution in ' +
      'rollback-alarm-template.jest.mjs.'
    );
  }
  return yaml.load(fs.readFileSync(filePath, 'utf8'), { schema: buildCfnSchema() });
}

/**
 * Collect the names of the conditions a template node uses: a resource-level Condition,
 * the first element of each Fn::If, and each { Condition: name } reference.
 *
 * @private
 * @param {*} node - Any parsed template node
 * @param {Set<string>} [found=new Set()] - Accumulator
 * @returns {Set<string>} The condition names
 * @example
 * collectConditionNames({ Condition: 'IsNotDevelopment' }); // Set { 'IsNotDevelopment' }
 */
function collectConditionNames(node, found = new Set()) {
  if (Array.isArray(node)) {
    node.forEach(item => collectConditionNames(item, found));
  } else if (node !== null && typeof node === 'object') {
    Object.entries(node).forEach(([key, value]) => {
      if (key === 'Condition' && typeof value === 'string') {
        found.add(value);
      } else if (key === 'Fn::If' && Array.isArray(value) && typeof value[0] === 'string') {
        found.add(value[0]);
        value.slice(1).forEach(branch => collectConditionNames(branch, found));
      } else {
        collectConditionNames(value, found);
      }
    });
  }
  return found;
}

/**
 * Collect every name a condition references through Ref or an Fn::Sub placeholder,
 * following nested { Condition: name } references.
 *
 * @private
 * @param {string} conditionName - Name in the template's Conditions section
 * @param {Object} conditions - The parsed Conditions section
 * @param {Set<string>} [seen=new Set()] - Conditions already walked, against loops
 * @param {Set<string>} [found=new Set()] - Accumulator
 * @returns {Set<string>} The referenced parameter (or pseudo parameter) names
 * @throws {Error} When a used condition is not defined
 * @example
 * collectParameterReferences('IsProd', { IsProd: { 'Fn::Equals': [{ Ref: 'Env' }, 'PROD'] } });
 * // Set { 'Env' }
 */
function collectParameterReferences(conditionName, conditions, seen = new Set(), found = new Set()) {
  if (!Object.prototype.hasOwnProperty.call(conditions, conditionName)) {
    throw new Error(`Condition "${conditionName}" is used but not defined in Conditions`);
  }
  if (seen.has(conditionName)) {
    return found;
  }
  seen.add(conditionName);
  const walk = node => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node !== null && typeof node === 'object') {
      Object.entries(node).forEach(([key, value]) => {
        if (key === 'Ref' && typeof value === 'string') {
          found.add(value);
        } else if (key === 'Condition' && typeof value === 'string') {
          collectParameterReferences(value, conditions, seen, found);
        } else if (key === 'Fn::Sub') {
          const text = Array.isArray(value) ? value[0] : value;
          if (typeof text === 'string') {
            for (const match of text.matchAll(/\$\{([^}!]+)\}/g)) {
              found.add(match[1].split('.')[0]);
            }
          }
          if (Array.isArray(value)) {
            walk(value.slice(1));
          }
        } else {
          walk(value);
        }
      });
    }
  };
  walk(conditions[conditionName]);
  return found;
}

/**
 * Return the target of an Fn::GetAtt as "Resource.Attribute", for the short and long forms.
 *
 * @private
 * @param {*} value - A parsed intrinsic
 * @returns {string|undefined} The dotted target, or undefined when the value is not a GetAtt
 * @example
 * getAttTarget({ 'Fn::GetAtt': ['Fn', 'Version'] }); // 'Fn.Version'
 */
function getAttTarget(value) {
  const att = value !== null && typeof value === 'object' ? value['Fn::GetAtt'] : undefined;
  return Array.isArray(att) ? att.join('.') : att;
}

describe('Architecture: rollback alarm wiring in template.yml', () => {
  let template;
  let alarm;
  let props;

  beforeAll(() => {
    template = loadTemplate(TEMPLATE_PATH);
    alarm = (template.Resources || {})[VERSION_ALARM] || {};
    props = alarm.Properties || {};
  });

  describe('Version alarm definition', () => {
    it('A1: ReadLambdaVersionErrorsAlarm counts AWS/Lambda Errors (Sum)', () => {
      expect(Object.keys(template.Resources)).toContain(VERSION_ALARM);
      expect(alarm.Type).toBe('AWS::CloudWatch::Alarm');
      expect({
        Namespace: props.Namespace,
        MetricName: props.MetricName,
        Statistic: props.Statistic
      }).toEqual({ Namespace: 'AWS/Lambda', MetricName: 'Errors', Statistic: 'Sum' });
    });

    it('A2: dimensions are FunctionName, Resource on the alias, and ExecutedVersion on the published version', () => {
      // >! A wrong or missing dimension leaves the alarm OK forever (notBreaching)
      const aliasName = template.Resources[FUNCTION].Properties.AutoPublishAlias;
      expect(typeof aliasName).toBe('string');
      expect(aliasName.length).toBeGreaterThan(0);

      const dimensions = props.Dimensions || [];
      expect(dimensions.map(d => d.Name).sort()).toEqual(['ExecutedVersion', 'FunctionName', 'Resource']);
      const byName = Object.fromEntries(dimensions.map(d => [d.Name, d.Value]));
      expect(byName.FunctionName).toEqual({ Ref: FUNCTION });
      expect(byName.Resource).toEqual({ 'Fn::Sub': '${' + FUNCTION + '}:' + aliasName });
      expect(getAttTarget(byName.ExecutedVersion)).toBe(`${FUNCTION}.Version.Version`);
    });

    it('A3: one 60 s period, more than 0 errors, missing data not breaching', () => {
      expect({
        Period: props.Period,
        EvaluationPeriods: props.EvaluationPeriods,
        DatapointsToAlarm: props.DatapointsToAlarm,
        ComparisonOperator: props.ComparisonOperator,
        Threshold: props.Threshold,
        TreatMissingData: props.TreatMissingData
      }).toEqual({
        Period: 60,
        EvaluationPeriods: 1,
        DatapointsToAlarm: 1,
        ComparisonOperator: 'GreaterThanThreshold',
        Threshold: 0,
        TreatMissingData: 'notBreaching'
      });
    });
  });

  describe('A4: environment wiring', () => {
    it('A4 TEST: exists in TEST and PROD, not in DEV', () => {
      expect(alarm.Condition).toBe('IsNotDevelopment');
      expect(template.Conditions.IsNotDevelopment).toEqual({
        'Fn::Not': [{ 'Fn::Equals': [{ Ref: ENVIRONMENT_PARAMETER }, 'DEV'] }]
      });
    });

    it('A4 PROD: actions only where CreateAlarms creates the topic', () => {
      expect(props.ActionsEnabled).toEqual({ 'Fn::If': ['CreateAlarms', true, false] });
      expect(props.AlarmActions).toEqual({
        'Fn::If': ['CreateAlarms', [{ Ref: TOPIC }], NO_VALUE]
      });
      expect(template.Conditions.CreateAlarms).toEqual({
        'Fn::Equals': [{ Ref: ENVIRONMENT_PARAMETER }, 'PROD']
      });
      expect(template.Resources[TOPIC].Condition).toBe('CreateAlarms');
    });
  });

  describe('A5: deployment preference', () => {
    it('A5: PROD lists only the Version alarm; TEST and DEV list none', () => {
      // >! The Function-wide alarm must not gate the shift: old-version errors would roll back a healthy candidate (Q1)
      const alarms = template.Resources[FUNCTION].Properties.DeploymentPreference.Alarms;
      expect(JSON.stringify(alarms)).not.toContain(`"${FUNCTION_WIDE_ALARM}"`);
      expect(alarms).toEqual({
        'Fn::If': ['CreateAlarms', [{ Ref: VERSION_ALARM }], [NO_VALUE]]
      });
    });
  });

  describe('A6: function-wide alarm', () => {
    it('A6: ReadLambdaErrorsAlarm stays for email and the dashboard', () => {
      const functionWide = template.Resources[FUNCTION_WIDE_ALARM];
      expect(functionWide).toBeDefined();
      expect(functionWide.Type).toBe('AWS::CloudWatch::Alarm');
      expect(functionWide.Condition).toBe('CreateAlarms');
      expect(functionWide.Properties.AlarmActions).toContainEqual({ Ref: TOPIC });
    });
  });

  describe('A7: conditions read DeployEnvironment only', () => {
    it('A7: no condition used by the alarm or DeploymentPreference.Alarms reads StageId or another parameter', () => {
      // >! beta must run the template branch prod receives (Q9, Q10)
      const used = collectConditionNames(alarm);
      collectConditionNames(template.Resources[FUNCTION].Properties.DeploymentPreference.Alarms, used);
      expect(used.has(alarm.Condition)).toBe(true);
      const referenced = new Set();
      used.forEach(name => collectParameterReferences(name, template.Conditions || {}, new Set(), referenced));
      expect([...referenced]).toEqual([ENVIRONMENT_PARAMETER]);
    });
  });
});
