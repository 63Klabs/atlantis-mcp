// Derived names, Lookups, and Expressions for the agent-deploy kit (design.md Section 7,
// Requirements 6.1 to 6.4 and 6.6).
//
// This file has no side effects. It reads the Naming table once when asked and never calls AWS:
// a Lookup reads a stack through `describeStack`, a function the caller injects. The caller is
// the `names` operation (task 2.6) or the bootstrap, and it decides how the stack is described.
//
// Terms (requirements.md Glossary):
//   - A Derived name is a name built from the Naming table (or the Manifest `names`) and the
//     identifiers P (PREFIX), J (PROJECT_ID), S (STAGE_ID), R (REGION), and A (ACCOUNT_ID).
//   - Its Expression is the same pattern written with the Stage variable names, for example
//     `${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline`. The masker prints the Expression where the
//     value would be, so the Expression, not the value, is what reaches any output.
//   - A Lookup value is a stack output (for example the CloudFront domain).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the Naming table lives (`scripts/naming/atlantis.json`). */
export const NAMING_TABLE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'naming', 'atlantis.json');

/** The Manifest `templates` slots, in the order their names are derived. */
export const TEMPLATE_SLOTS = Object.freeze(['pipeline', 'network', 'storage']);

/** Table placeholder letters and the Stage variable each stands for. */
export const TABLE_VARIABLES = Object.freeze({
  P: 'PREFIX', J: 'PROJECT_ID', S: 'STAGE_ID', R: 'REGION', A: 'ACCOUNT_ID'
});

const PLACEHOLDER = /\$\{([A-Za-z][A-Za-z0-9_]{0,31})\}/g;
const TEMPLATE_REF = /^[a-z][a-z0-9-]{0,40}@[0-9]{1,3}(\.[0-9]{1,3})?$/;
const MAX_INHERIT_DEPTH = 4;
// >! Identifier shapes. A value that fails is refused without being printed, so a bad Stage
// >! value can neither build a name nor reach an output through an error message.
const ID_PATTERNS = Object.freeze({
  P: /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/,
  J: /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/,
  S: /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/,
  R: /^[a-z]{2,4}(?:-[a-z]{2,10}){1,2}-[0-9]$/,
  A: /^[0-9]{12}$/
});
const OUTPUT_VALUE = /^[!-~]{1,2048}$/;
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?$/;
const PARAMETER_VALUE = /^[!-~]{1,256}$/;

/**
 * Thrown when the Manifest names a template the Naming table does not hold (Requirement 6.6).
 * The message is the text that follows `STOP: `.
 *
 * @example
 * try {
 *   resolveTemplate(table, 'network@0.9');
 * } catch (error) {
 *   stop(error.message); // STOP: unknown template network@0.9
 * }
 */
export class UnknownTemplateError extends Error {
  /**
   * @param {string} ref - The template reference from the Manifest, such as `network@0.2`
   */
  constructor(ref) {
    // >! A reference that does not have the Manifest's template shape is never echoed.
    super(`unknown template ${typeof ref === 'string' && TEMPLATE_REF.test(ref) ? ref : '<invalid>'}`);
    this.name = 'UnknownTemplateError';
  }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * Read the Naming table.
 *
 * @param {string} [path=NAMING_TABLE_PATH] - Path of the table
 * @returns {Object} The parsed table, frozen
 * @example
 * const table = loadNamingTable();
 * Object.keys(table); // ['pipeline@2', 'pipeline-github@2', 'network@0.2', 'storage-s3-artifacts@2', 'storage-s3-oac-for-cloudfront@0.2']
 */
export function loadNamingTable(path = NAMING_TABLE_PATH) {
  return deepFreeze(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * Find one template in the table and apply `inherits` (a child's names and lookups are added to
 * its parent's; the child wins on a clash).
 *
 * @param {Object} table - The Naming table
 * @param {string} ref - A template reference such as `pipeline@2` or `network@0.2`
 * @param {number} [depth=0] - Inheritance depth, for the loop guard
 * @returns {{ref: string, sources: Array<string>, names: Object.<string, string>, lookups: Object.<string, {stack: string, output: string}>, ssmAppHierarchy: (string|null)}} The template
 * @throws {UnknownTemplateError} When the table does not hold `ref`, or a chain of `inherits` is too deep
 * @example
 * resolveTemplate(table, 'pipeline-github@2').names.pipeline; // '${P}-${J}-${S}-Pipeline'
 */
export function resolveTemplate(table, ref, depth = 0) {
  if (typeof ref !== 'string' || !Object.hasOwn(table, ref) || depth > MAX_INHERIT_DEPTH) {
    throw new UnknownTemplateError(ref);
  }
  const entry = table[ref];
  const parent = entry.inherits ? resolveTemplate(table, entry.inherits, depth + 1) : null;
  return Object.freeze({
    ref,
    sources: Object.freeze([...(entry.sources ?? parent?.sources ?? [])]),
    names: Object.freeze({ ...(parent?.names ?? {}), ...(entry.names ?? {}) }),
    lookups: Object.freeze({ ...(parent?.lookups ?? {}), ...(entry.lookups ?? {}) }),
    ssmAppHierarchy: entry.ssmAppHierarchy ?? parent?.ssmAppHierarchy ?? null
  });
}

/**
 * Resolve every template the Manifest names, in slot order.
 *
 * @param {Object} table - The Naming table
 * @param {Object.<string, string>} templates - The Manifest `templates` map
 * @returns {Object.<string, Object>} Slot name to resolved template (see {@link resolveTemplate})
 * @throws {UnknownTemplateError} When any reference is not in the table
 * @example
 * resolveTemplates(table, { pipeline: 'pipeline@2', network: 'network@0.2' }).network.ref; // 'network@0.2'
 */
export function resolveTemplates(table, templates) {
  const resolved = {};
  for (const slot of TEMPLATE_SLOTS) {
    if (Object.hasOwn(templates, slot)) {
      resolved[slot] = resolveTemplate(table, templates[slot]);
    }
  }
  return resolved;
}

/**
 * Replace each `${key}` in a pattern with its value.
 *
 * @param {string} pattern - A pattern such as `${P}-${J}-${S}-Pipeline`
 * @param {Object.<string, string>} values - Values by placeholder key
 * @returns {string} The built text
 * @throws {RangeError} When the pattern holds a placeholder that `values` does not define, or a `${` that is not a well-formed placeholder
 * @example
 * substitute('${P}-${J}-${S}-Build', { P: 'acme', J: 'app', S: 'test' }); // 'acme-app-test-Build'
 */
export function substitute(pattern, values) {
  // >! A `${` that is not a well-formed placeholder is refused, so it cannot pass into a name.
  if (pattern.replace(PLACEHOLDER, '').includes('${')) {
    throw new RangeError('malformed placeholder');
  }
  return pattern.replace(PLACEHOLDER, (_match, key) => {
    if (!Object.hasOwn(values, key)) {
      throw new RangeError(`unknown placeholder ${key}`);
    }
    return values[key];
  });
}

/**
 * Write a table pattern as an Expression: `${P}` becomes `${PREFIX}`, `${J}` becomes
 * `${PROJECT_ID}`, and so on. Other placeholders (`${ParameterStoreHierarchy}`) stay as they are,
 * and a Manifest pattern (already in Stage variable names) comes back unchanged.
 *
 * @param {string} pattern - A table or Manifest pattern
 * @returns {string} The Expression
 * @example
 * toExpression('${P}-${J}-${S}-Pipeline'); // '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline'
 */
export function toExpression(pattern) {
  return pattern.replace(PLACEHOLDER, (match, key) => (
    Object.hasOwn(TABLE_VARIABLES, key) ? `\${${TABLE_VARIABLES[key]}}` : match
  ));
}

/**
 * The line that stands in for a Lookup value whose output is absent (Requirement 6.3).
 *
 * @param {string} name - The Lookup, endpoint, or parameter name
 * @returns {string} `SKIPPED (no output): <name>`
 * @example
 * skippedLine('cloudfrontDomain'); // 'SKIPPED (no output): cloudfrontDomain'
 */
export function skippedLine(name) {
  return `SKIPPED (no output): ${name}`;
}

/**
 * Reduce a URL (or a bare host) to its host, with an optional port. A scheme other than
 * `http` or `https`, a user name or password, and anything that is not a host name give `null`.
 *
 * @param {string} value - For example `https://api.example.com/v1/` or `d111.cloudfront.net`
 * @returns {string|null} The host, or `null`
 * @example
 * reduceToHost('https://api.example.com/v1'); // 'api.example.com'
 */
export function reduceToHost(value) {
  if (typeof value !== 'string' || !OUTPUT_VALUE.test(value)) {
    return null;
  }
  let rest = value;
  const schemeEnd = rest.indexOf('://');
  if (schemeEnd !== -1) {
    if (!/^https?$/i.test(rest.slice(0, schemeEnd))) {
      return null;
    }
    rest = rest.slice(schemeEnd + 3);
  }
  const pathStart = rest.search(/[/?#]/);
  if (pathStart !== -1) {
    rest = rest.slice(0, pathStart);
  }
  return HOST.test(rest) ? rest : null;
}

function toUpperSnake(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/**
 * Stage-file overrides the `names` operation compares with a Derived name or Lookup value
 * (Requirement 6.5), and what each one is compared with.
 */
export const OVERRIDE_TARGETS = Object.freeze({
  PIPELINE_ARN: Object.freeze({ derived: 'pipelineArn' }),
  APPLICATION_STACK_NAME: Object.freeze({ derived: 'applicationStack' }),
  PIPELINE_STACK_NAME: Object.freeze({ derived: 'pipelineStack' }),
  NETWORK_STACK_NAME: Object.freeze({ derived: 'networkStack' }),
  STORAGE_STACK_NAME: Object.freeze({ derived: 'storageStack' }),
  CLOUDFRONT_DOMAIN: Object.freeze({ lookup: 'cloudfrontDomain' }),
  CLOUDFRONT_DIST_ARN: Object.freeze({ distributionArn: true }),
  MCP_ENDPOINT: Object.freeze({ endpoint: 'mcp' })
});

/**
 * Derived names and Lookups for one Stage.
 *
 * @example
 * const naming = createNaming({
 *   table: loadNamingTable(),
 *   templates: manifest.templates,
 *   names: manifest.names,
 *   endpoints: manifest.endpoints,
 *   ids: { P: 'acme', J: 'app', S: 'test', R: 'us-east-1', A: '123456789012' },
 *   describeStack: async (kind, stackName) => describeStackThroughAws(stackName)
 * });
 * naming.value('pipeline');      // 'acme-app-test-Pipeline'
 * naming.expression('pipeline'); // '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Pipeline'
 */
export class Naming {
  #ids;
  #entries;
  #byName;
  #lookups;
  #endpoints;
  #ssmPattern;
  #describeStack;
  #stacks = new Map();

  /**
   * @param {Object} options - Options
   * @param {Object} options.table - The Naming table ({@link loadNamingTable})
   * @param {Object.<string, string>} options.templates - The Manifest `templates` map
   * @param {Object.<string, string>} [options.names={}] - The Manifest `names` map (patterns of `${PREFIX}`, `${PROJECT_ID}`, `${STAGE_ID}`)
   * @param {Object.<string, {sources: Array<string>, path?: string}>} [options.endpoints={}] - The Manifest `endpoints` map
   * @param {{P: string, J: string, S: string, R: string, A: string}} options.ids - The Stage identifiers
   * @param {function(string, string): Promise<(Object|null)>} [options.describeStack] - Describes a stack
   *   from its kind (`network`, `pipeline`, and so on) and its derived name. Resolves to the stack object
   *   (`Outputs` and `Parameters` arrays as `describe-stacks` returns them) or `null` for no stack.
   *   Called at most once per kind. Without it every Lookup is absent
   * @throws {UnknownTemplateError} When a template is not in the table
   * @throws {RangeError} When an identifier is malformed, a pattern holds a placeholder it may not,
   *   or two names are the same
   */
  constructor({ table, templates, names = {}, endpoints = {}, ids, describeStack }) {
    for (const [key, pattern] of Object.entries(ID_PATTERNS)) {
      // >! The value is never part of the message.
      if (typeof ids?.[key] !== 'string' || !pattern.test(ids[key])) {
        throw new RangeError(`invalid identifier ${key}`);
      }
    }
    this.#ids = Object.freeze({ P: ids.P, J: ids.J, S: ids.S, R: ids.R, A: ids.A });
    this.#describeStack = describeStack ?? null;
    this.#endpoints = endpoints;
    const resolved = resolveTemplates(table, templates);
    const entries = [];
    const byName = new Map();
    const add = (entry) => {
      if (byName.has(entry.name)) {
        throw new RangeError(`duplicate derived name ${entry.name}`);
      }
      byName.set(entry.name, entry);
      entries.push(Object.freeze(entry));
    };
    this.#lookups = new Map();
    this.#ssmPattern = null;
    for (const slot of TEMPLATE_SLOTS) {
      const template = resolved[slot];
      if (!template) {
        continue;
      }
      for (const [name, pattern] of Object.entries(template.names)) {
        add({
          name, source: 'table', template: template.ref,
          value: substitute(pattern, this.#ids), expression: toExpression(pattern)
        });
      }
      for (const [name, spec] of Object.entries(template.lookups)) {
        this.#lookups.set(name, spec);
      }
      if (slot === 'pipeline' && template.ssmAppHierarchy) {
        this.#ssmPattern = template.ssmAppHierarchy;
      }
    }
    const manifestValues = {
      PREFIX: this.#ids.P, PROJECT_ID: this.#ids.J, STAGE_ID: this.#ids.S
    };
    for (const [name, pattern] of Object.entries(names)) {
      add({
        name, source: 'manifest', template: null,
        value: substitute(pattern, manifestValues), expression: pattern
      });
    }
    this.#entries = Object.freeze(entries);
    this.#byName = byName;
  }

  /** @returns {ReadonlyArray<{name: string, source: string, template: (string|null), value: string, expression: string}>} Every Derived name: the templates' in slot order, then the Manifest's */
  get entries() {
    return this.#entries;
  }

  /**
   * @param {string} name - A Derived name key such as `pipeline`
   * @returns {boolean} Whether the name exists
   */
  has(name) {
    return this.#byName.has(name);
  }

  /**
   * @param {string} name - A Derived name key
   * @returns {string} The built name
   * @throws {RangeError} When the name does not exist
   * @example
   * naming.value('buildProject'); // 'acme-app-test-Build'
   */
  value(name) {
    return this.#entry(name).value;
  }

  /**
   * @param {string} name - A Derived name key
   * @returns {string} The Expression of the name
   * @throws {RangeError} When the name does not exist
   * @example
   * naming.expression('buildProject'); // '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build'
   */
  expression(name) {
    return this.#entry(name).expression;
  }

  #entry(name) {
    const entry = this.#byName.get(name);
    if (!entry) {
      throw new RangeError('unknown derived name');
    }
    return entry;
  }

  /** @returns {Array<string>} The Lookup names the Manifest's templates define */
  lookupNames() {
    return [...this.#lookups.keys()];
  }

  /**
   * The Expression a resolved Lookup value takes in output: `${CLOUDFRONT_DOMAIN}` for
   * `cloudfrontDomain`.
   *
   * @param {string} name - A Lookup name
   * @returns {string} The Expression
   * @example
   * naming.lookupExpression('cloudfrontDomain'); // '${CLOUDFRONT_DOMAIN}'
   */
  lookupExpression(name) {
    return `\${${toUpperSnake(name)}}`;
  }

  /**
   * The Expression a resolved endpoint takes in output: `${MCP_ENDPOINT}` for `mcp`.
   *
   * @param {string} name - An endpoint name
   * @returns {string} The Expression
   * @example
   * naming.endpointExpression('mcp'); // '${MCP_ENDPOINT}'
   */
  endpointExpression(name) {
    return `\${${toUpperSnake(name)}_ENDPOINT}`;
  }

  // One describe call per stack kind per process. The promise is kept, so a second request for
  // the same kind waits for the first and never starts another call.
  #stack(kind) {
    if (!this.#stacks.has(kind)) {
      const stackName = this.#byName.get(`${kind}Stack`)?.value;
      const call = this.#describeStack && stackName
        ? Promise.resolve().then(() => this.#describeStack(kind, stackName))
        : Promise.resolve(null);
      this.#stacks.set(kind, call);
    }
    return this.#stacks.get(kind);
  }

  /**
   * Read one Lookup value from a stack output. The stack is described at most once per kind.
   *
   * @param {string} name - A Lookup name such as `cloudfrontDomain`
   * @returns {Promise<{name: string, found: true, value: string}|{name: string, found: false, line: string}>}
   *   The value, or `found: false` with the `SKIPPED (no output): <name>` line (Requirement 6.3)
   * @throws {RangeError} When no template the Manifest names defines the Lookup
   * @example
   * const result = await naming.lookup('cloudfrontDomain');
   * if (!result.found) {
   *   line(result.line);
   * }
   */
  async lookup(name) {
    if (!this.#lookups.has(name)) {
      throw new RangeError('unknown lookup');
    }
    const { stack: kind, output } = this.#lookups.get(name);
    const stack = await this.#stack(kind);
    const found = Array.isArray(stack?.Outputs)
      ? stack.Outputs.find((item) => item?.OutputKey === output)
      : undefined;
    const value = found?.OutputValue;
    if (typeof value !== 'string' || !OUTPUT_VALUE.test(value)) {
      return { name, found: false, line: skippedLine(name) };
    }
    return { name, found: true, value };
  }

  /**
   * Read one parameter of a stack (for example the network stack's `ApiOriginProtection`). The
   * stack is described at most once per kind, the same call that serves {@link Naming#lookup}.
   *
   * @param {string} kind - A stack kind such as `network` or `pipeline`
   * @param {string} key - The parameter key, such as `ApiOriginProtection`
   * @returns {Promise<{found: true, value: string}|{found: false}>} The value, or `found: false`
   *   when there is no such stack, no such parameter, or a value that is not plain printable text
   * @example
   * const protection = await naming.parameter('network', 'ApiOriginProtection');
   * if (protection.found && protection.value === 'true') { ... }
   */
  async parameter(kind, key) {
    const stack = await this.#stack(kind);
    const item = Array.isArray(stack?.Parameters)
      ? stack.Parameters.find((parameter) => parameter?.ParameterKey === key)
      : undefined;
    if (typeof item?.ParameterValue !== 'string' || !PARAMETER_VALUE.test(item.ParameterValue)) {
      return { found: false };
    }
    return { found: true, value: item.ParameterValue };
  }
  /**
   * Resolve an endpoint from its sources in the Manifest's order. The first source that yields a
   * host wins. A value is reduced to its host (`customApiUrl` is a full URL), and the URL is
   * `https://<host><path>`.
   *
   * @param {string} name - An endpoint name from the Manifest `endpoints`
   * @returns {Promise<{name: string, found: true, source: string, host: string, url: string}|{name: string, found: false, lines: Array<string>}>}
   *   The endpoint, or `found: false` with one `SKIPPED (no output): <source>` line per source
   * @throws {RangeError} When the endpoint or one of its sources is not defined
   * @example
   * const endpoint = await naming.endpoint('mcp');
   * endpoint.url; // 'https://api.example.com/mcp/v1'
   */
  async endpoint(name) {
    if (!Object.hasOwn(this.#endpoints, name)) {
      throw new RangeError('unknown endpoint');
    }
    const { sources, path = '' } = this.#endpoints[name];
    const lines = [];
    for (const source of sources) {
      const result = await this.lookup(source);
      const host = result.found ? reduceToHost(result.value) : null;
      if (host) {
        return { name, found: true, source, host, url: `https://${host}${path}` };
      }
      lines.push(skippedLine(source));
    }
    return { name, found: false, lines };
  }

  /**
   * The SSM application hierarchy, `${ParameterStoreHierarchy}${DeployEnvironment}/P-J-S/`. The
   * first two parts come from the pipeline stack's parameters. The result is used to print and
   * mask the name, never for a read.
   *
   * @returns {Promise<{name: string, expression: string, found: true, value: string}|{name: string, expression: string, found: false, lines: Array<string>}>}
   *   The hierarchy, or `found: false` with a `SKIPPED (no output)` line per missing parameter
   * @example
   * const hierarchy = await naming.ssmAppHierarchy();
   * hierarchy.expression; // '${ParameterStoreHierarchy}${DeployEnvironment}/${PREFIX}-${PROJECT_ID}-${STAGE_ID}/'
   */
  async ssmAppHierarchy() {
    const name = 'ssmAppHierarchy';
    if (!this.#ssmPattern) {
      return { name, expression: '', found: false, lines: [skippedLine(name)] };
    }
    const expression = toExpression(this.#ssmPattern);
    const stack = await this.#stack('pipeline');
    const parameters = {};
    const lines = [];
    for (const key of ['ParameterStoreHierarchy', 'DeployEnvironment']) {
      const item = Array.isArray(stack?.Parameters)
        ? stack.Parameters.find((parameter) => parameter?.ParameterKey === key)
        : undefined;
      if (typeof item?.ParameterValue === 'string' && PARAMETER_VALUE.test(item.ParameterValue)) {
        parameters[key] = item.ParameterValue;
      } else {
        lines.push(skippedLine(key));
      }
    }
    if (lines.length > 0) {
      return { name, expression, found: false, lines };
    }
    return { name, expression, found: true, value: substitute(this.#ssmPattern, { ...this.#ids, ...parameters }) };
  }

  /**
   * Compare a Stage-file override with the value this module derives for it. Nothing is printed
   * and neither value is returned (Requirement 6.5).
   *
   * @param {string} overrideName - An override such as `PIPELINE_ARN`
   * @param {string} overrideValue - The value the Stage file holds
   * @returns {Promise<('override matches'|'override differs'|null)>} The text to print, or `null`
   *   when the override has no target or the target cannot be resolved (a missing output prints
   *   its own `SKIPPED` line from {@link Naming#lookup})
   * @example
   * await naming.checkOverride('PIPELINE_ARN', 'arn:aws:codepipeline:us-east-1:123456789012:acme-app-test-Pipeline');
   * // 'override matches'
   */
  async checkOverride(overrideName, overrideValue) {
    if (!Object.hasOwn(OVERRIDE_TARGETS, overrideName) || typeof overrideValue !== 'string') {
      return null;
    }
    const target = OVERRIDE_TARGETS[overrideName];
    let expected = null;
    if (target.derived) {
      expected = this.#byName.get(target.derived)?.value ?? null;
    } else if (target.lookup) {
      const result = this.#lookups.has(target.lookup) ? await this.lookup(target.lookup) : null;
      expected = result?.found ? result.value : null;
    } else if (target.distributionArn) {
      const result = this.#lookups.has('cloudfrontDistributionId') ? await this.lookup('cloudfrontDistributionId') : null;
      expected = result?.found ? `arn:aws:cloudfront::${this.#ids.A}:distribution/${result.value}` : null;
    } else if (target.endpoint) {
      const result = Object.hasOwn(this.#endpoints, target.endpoint) ? await this.endpoint(target.endpoint) : null;
      expected = result?.found ? result.url : null;
    }
    if (expected === null) {
      return null;
    }
    const trim = (text) => text.replace(/\/+$/, '');
    return trim(overrideValue) === trim(expected) ? 'override matches' : 'override differs';
  }
}

/**
 * Build a {@link Naming} object. Same as `new Naming(options)`.
 *
 * @param {Object} options - See the {@link Naming} constructor
 * @returns {Naming} The derived names and Lookups of one Stage
 * @throws {UnknownTemplateError} When a template is not in the table
 * @throws {RangeError} When an identifier or a pattern is invalid
 * @example
 * const naming = createNaming({ table, templates: { pipeline: 'pipeline@2' }, ids });
 */
export function createNaming(options) {
  return new Naming(options);
}

/** The fixed `--query` of the stack reader: the two arrays Lookups and the SSM hierarchy read. */
export const STACK_READER_QUERY = 'Stacks[0].{Outputs: Outputs, Parameters: Parameters}';

/**
 * Build the `describeStack(kind, stackName)` function that {@link Naming} calls for a Lookup
 * (design.md Section 7, G3). It makes one `cloudformation describe-stacks` call through the AWS
 * layer's `core` allowlist. {@link Naming} calls it at most once per stack kind, so the process
 * makes one call per kind.
 *
 * A stack that does not exist (CloudFormation answers `ValidationError`) gives `null`, which makes
 * every Lookup of that kind absent (`SKIPPED (no output): <name>`). Any other error reaches the
 * caller, which prints the AWS layer's `STOP`.
 *
 * @param {{call: function(string, string, string, Array<string>, Object=): Promise<*>}} aws - The AWS layer of the running operation (`createAws(...)`)
 * @returns {function(string, string): Promise<(Object|null)>} The reader for {@link createNaming}
 * @example
 * const naming = createNaming({ table, templates, ids, describeStack: createStackReader(aws) });
 * const domain = await naming.lookup('cloudfrontDomain');
 */
export function createStackReader(aws) {
  return async function describeStack(_kind, stackName) {
    try {
      const stack = await aws.call('core', 'cloudformation', 'describe-stacks',
        ['--stack-name', stackName], { query: STACK_READER_QUERY });
      return stack !== null && typeof stack === 'object' && !Array.isArray(stack) ? stack : null;
    } catch (error) {
      // >! Only "the stack does not exist" is turned into an absent stack. Every other failure
      // >! (AccessDenied, a timeout) must stop the operation and never read as "no outputs".
      if (error?.code === 'ValidationError') {
        return null;
      }
      throw error;
    }
  };
}

// A version as the Atlantis templates write it. The `\b` before the `v` keeps `xv1.2.3` out, and
// each number is at most three digits, so the match is linear.
const TEMPLATE_VERSION = /\bv(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/;
const VERSION_TAG_KEY = /version/i;
const MAX_VERSION_TEXT = 4096;

function matchVersion(text, from) {
  if (typeof text !== 'string' || text.length > MAX_VERSION_TEXT) {
    return null;
  }
  const match = TEMPLATE_VERSION.exec(text);
  return match === null
    ? null
    : { found: true, major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), text: match[0], from };
}

/**
 * Find the template version a stack exposes (design.md Section 7, Requirement 6.7). `description`
 * and `tags` are the two parts of the query `Stacks[0].[Description,Tags]`. The description is
 * searched first, then the value of each tag whose key contains `version` (any case). Other tags
 * are ignored, so a release tag such as `Release=v9.9.9` cannot be taken for the template's
 * version. The first `v<major>.<minor>.<patch>` found wins. Pure: no AWS call, no output.
 *
 * V13 (pilot P1) settles where the Atlantis templates really expose the version.
 *
 * @param {(string|null|undefined)} description - The stack description
 * @param {(Array<{Key: string, Value: string}>|null|undefined)} tags - The stack tags
 * @returns {{found: true, major: number, minor: number, patch: number, text: string, from: ('description'|'tag')}|{found: false}} The version, or `found: false`
 * @example
 * findTemplateVersion('Pipeline template v2.0.15', []); // { found: true, major: 2, minor: 0, patch: 15, text: 'v2.0.15', from: 'description' }
 * findTemplateVersion(null, [{ Key: 'atlantis:TemplateVersion', Value: 'v0.2.1' }]).from; // 'tag'
 * findTemplateVersion('A stack', []); // { found: false }
 */
export function findTemplateVersion(description, tags) {
  const fromDescription = matchVersion(description, 'description');
  if (fromDescription !== null) {
    return fromDescription;
  }
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag?.Key === 'string' && VERSION_TAG_KEY.test(tag.Key)) {
        const fromTag = matchVersion(tag.Value, 'tag');
        if (fromTag !== null) {
          return fromTag;
        }
      }
    }
  }
  return { found: false };
}

/**
 * Compare the version a stack exposes with the Manifest's template reference (Requirement 6.7,
 * design.md Section 7). A different major version is `stop`, a different minor version is `warn`
 * (compared only when the reference has a minor part, as `network@0.2` does and `pipeline@2`
 * does not), and no version is `ok` with the text `ok: no template version exposed`.
 * `line` is the text for the caller to print after `STOP: `, `WARN: `, or as it stands.
 * Pure: it prints nothing. `preflight` (task 3.5) prints it.
 *
 * @param {string} templateRef - The Manifest's template reference, such as `pipeline@2` or `network@0.2`
 * @param {({found: boolean}|Object)} version - The result of {@link findTemplateVersion}
 * @returns {{level: ('ok'|'warn'|'stop'), line: string}} The level and the text
 * @throws {RangeError} When `templateRef` is not a template reference
 * @example
 * compareTemplateVersion('pipeline@2', { found: false }); // { level: 'ok', line: 'ok: no template version exposed' }
 * compareTemplateVersion('pipeline@2', findTemplateVersion('v3.0.0', [])).level; // 'stop'
 * compareTemplateVersion('network@0.2', findTemplateVersion('v0.3.1', [])).level; // 'warn'
 */
export function compareTemplateVersion(templateRef, version) {
  if (typeof templateRef !== 'string' || !TEMPLATE_REF.test(templateRef)) {
    throw new RangeError('invalid template reference');
  }
  const [name, numbers] = templateRef.split('@');
  const [expectedMajor, expectedMinor] = numbers.split('.').map(Number);
  if (version?.found !== true) {
    return { level: 'ok', line: 'ok: no template version exposed' };
  }
  const context = `(manifest ${templateRef}, stack ${version.text})`;
  if (version.major !== expectedMajor) {
    return { level: 'stop', line: `template ${name} major version differs ${context}` };
  }
  if (expectedMinor !== undefined && version.minor !== expectedMinor) {
    return { level: 'warn', line: `template ${name} minor version differs ${context}` };
  }
  return { level: 'ok', line: `ok: template ${name} ${version.text}` };
}
