// JSON Schema subset validator for the agent-deploy kit (design.md Section 4, Requirement 2.1).
//
// It implements exactly these keywords and no others: `type`, `properties`, `required`,
// `additionalProperties`, `enum`, `const`, `pattern`, `items`, `minItems`, `maxItems`,
// `minimum`, `maximum`, `maxLength`, `$defs`, `$ref`, and `not`. A schema that uses any other
// keyword is a kit error and makes `validate` throw. A failure is reported as a JSON pointer
// into the instance plus a message. A message never holds an instance value, because a
// Manifest can carry text a person pasted by mistake.
//
// Two reading notes:
// - `$ref` accepts only `#/$defs/<name>`. Like draft 2020-12, siblings of `$ref` are evaluated.
// - The root may also carry `$schema`. It declares the draft and is not evaluated.

/** The keywords this validator evaluates. */
export const SUPPORTED_KEYWORDS = Object.freeze([
  'type', 'properties', 'required', 'additionalProperties', 'enum', 'const', 'pattern', 'items',
  'minItems', 'maxItems', 'minimum', 'maximum', 'maxLength', '$defs', '$ref', 'not'
]);

const KEYWORD_SET = new Set(SUPPORTED_KEYWORDS);
const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);
const MAX_REF_DEPTH = 32;
const REF_PREFIX = '#/$defs/';

const patternCache = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function typeMatches(type, value) {
  switch (type) {
    case 'object': return isPlainObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: throw new RangeError(`unsupported schema type ${String(type)}`);
  }
}

function deepEqual(left, right) {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length
      && keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
  }
  return false;
}

function compile(pattern) {
  let regex = patternCache.get(pattern);
  if (regex === undefined) {
    // >! The `u` flag makes the engine strict about escapes. Patterns come from the kit's own
    // >! schema file, are anchored, and avoid nested quantifiers, so matching is linear.
    regex = new RegExp(pattern, 'u');
    patternCache.set(pattern, regex);
  }
  return regex;
}

/**
 * Escape one reference token for a JSON pointer (RFC 6901).
 *
 * @param {string|number} token - A property name or array index
 * @returns {string} The token with `~` as `~0` and `/` as `~1`
 * @example
 * escapePointerToken('a/b'); // 'a~1b'
 */
export function escapePointerToken(token) {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * List the keywords of a schema that are outside the supported subset. It looks only at the
 * places where a keyword can stand, so property names and `enum` or `const` values are not
 * mistaken for keywords.
 *
 * @param {Object} schema - The schema document
 * @returns {Array<{path: string, keyword: string}>} One entry per unsupported keyword, with the
 *   schema path (for example `#/properties/caps/foo`). Empty when the schema is within the subset
 * @example
 * findUnsupportedKeywords({ type: 'object', format: 'uri' }); // [{ path: '#/format', keyword: 'format' }]
 */
export function findUnsupportedKeywords(schema) {
  const found = [];
  const visit = (node, path, isRoot) => {
    if (!isPlainObject(node)) {
      return;
    }
    for (const keyword of Object.keys(node)) {
      if (!KEYWORD_SET.has(keyword) && !(isRoot && keyword === '$schema')) {
        found.push({ path: `${path}/${keyword}`, keyword });
      }
    }
    for (const [name, child] of Object.entries(isPlainObject(node.properties) ? node.properties : {})) {
      visit(child, `${path}/properties/${name}`, false);
    }
    for (const [name, child] of Object.entries(isPlainObject(node.$defs) ? node.$defs : {})) {
      visit(child, `${path}/$defs/${name}`, false);
    }
    visit(node.items, `${path}/items`, false);
    visit(node.additionalProperties, `${path}/additionalProperties`, false);
    visit(node.not, `${path}/not`, false);
  };
  visit(schema, '#', true);
  return found;
}

function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith(REF_PREFIX)) {
    throw new RangeError('unsupported $ref (only #/$defs/<name>)');
  }
  const name = ref.slice(REF_PREFIX.length);
  if (!isPlainObject(root.$defs) || !Object.hasOwn(root.$defs, name)) {
    throw new RangeError('$ref target not found');
  }
  return root.$defs[name];
}

function evaluate(root, node, value, pointer, schemaPath, errors, refDepth) {
  if (!isPlainObject(node)) {
    throw new RangeError(`schema at ${schemaPath} is not an object`);
  }
  for (const keyword of Object.keys(node)) {
    if (!KEYWORD_SET.has(keyword) && !(schemaPath === '#' && keyword === '$schema')) {
      throw new RangeError(`unsupported schema keyword ${keyword} at ${schemaPath}`);
    }
  }
  const fail = (keyword, message, at = pointer) => {
    errors.push({ pointer: at, keyword, schemaPath: `${schemaPath}/${keyword}`, message });
  };

  if (node.$ref !== undefined) {
    if (refDepth >= MAX_REF_DEPTH) {
      throw new RangeError('$ref nesting too deep');
    }
    evaluate(root, resolveRef(root, node.$ref), value, pointer, node.$ref, errors, refDepth + 1);
  }

  if (node.type !== undefined) {
    if (!TYPES.has(node.type)) {
      throw new RangeError(`unsupported schema type at ${schemaPath}`);
    }
    if (!typeMatches(node.type, value)) {
      fail('type', `must be of type ${node.type}`);
      // Nothing else can be checked on a value of the wrong type.
      return;
    }
  }
  if (node.enum !== undefined && !node.enum.some((allowed) => deepEqual(allowed, value))) {
    fail('enum', 'is not one of the allowed values');
  }
  if (node.const !== undefined && !deepEqual(node.const, value)) {
    fail('const', 'is not the required value');
  }

  if (typeof value === 'string') {
    if (node.maxLength !== undefined && [...value].length > node.maxLength) {
      fail('maxLength', `is longer than ${node.maxLength} characters`);
    } else if (node.pattern !== undefined && !compile(node.pattern).test(value)) {
      fail('pattern', 'does not match the required pattern');
    }
  }
  if (typeof value === 'number') {
    if (node.minimum !== undefined && value < node.minimum) {
      fail('minimum', `is below ${node.minimum}`);
    }
    if (node.maximum !== undefined && value > node.maximum) {
      fail('maximum', `is above ${node.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) {
      fail('minItems', `has fewer than ${node.minItems} items`);
    }
    if (node.maxItems !== undefined && value.length > node.maxItems) {
      fail('maxItems', `has more than ${node.maxItems} items`);
    }
    if (node.items !== undefined) {
      value.forEach((item, index) => {
        evaluate(root, node.items, item, `${pointer}/${index}`, `${schemaPath}/items`, errors, refDepth);
      });
    }
  }
  if (isPlainObject(value)) {
    for (const name of node.required ?? []) {
      if (!Object.hasOwn(value, name)) {
        fail('required', `is missing required property "${name}"`);
      }
    }
    const declared = isPlainObject(node.properties) ? node.properties : {};
    for (const [name, child] of Object.entries(declared)) {
      if (Object.hasOwn(value, name)) {
        evaluate(root, child, value[name], `${pointer}/${escapePointerToken(name)}`,
          `${schemaPath}/properties/${name}`, errors, refDepth);
      }
    }
    if (node.additionalProperties !== undefined) {
      for (const name of Object.keys(value)) {
        if (Object.hasOwn(declared, name)) {
          continue;
        }
        const at = `${pointer}/${escapePointerToken(name)}`;
        if (node.additionalProperties === false) {
          fail('additionalProperties', 'is not an allowed property', at);
        } else if (node.additionalProperties !== true) {
          evaluate(root, node.additionalProperties, value[name], at,
            `${schemaPath}/additionalProperties`, errors, refDepth);
        }
      }
    }
  }
  if (node.not !== undefined) {
    const scratch = [];
    evaluate(root, node.not, value, pointer, `${schemaPath}/not`, scratch, refDepth);
    if (scratch.length === 0) {
      fail('not', 'matches a form that is not allowed');
    }
  }
}

/**
 * Validate an instance against a schema of the supported subset.
 *
 * @param {Object} schema - The schema document (for example `references/manifest.schema.json`)
 * @param {*} instance - The parsed JSON value to check
 * @returns {{valid: boolean, errors: Array<{pointer: string, keyword: string, schemaPath: string, message: string}>}}
 *   `errors` lists every failure. `pointer` is the JSON pointer into the instance (`''` for the
 *   root). `message` never holds an instance value
 * @throws {RangeError} When the schema uses a keyword or form outside the subset (a kit error,
 *   not a problem with the instance)
 * @example
 * const schema = { type: 'object', required: ['a'], properties: { a: { type: 'integer', minimum: 1 } } };
 * validate(schema, { a: 0 }).errors[0].pointer; // '/a'
 */
export function validate(schema, instance) {
  const errors = [];
  evaluate(schema, schema, instance, '', '#', errors, 0);
  return { valid: errors.length === 0, errors };
}
