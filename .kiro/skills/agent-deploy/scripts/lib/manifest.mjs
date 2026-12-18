// Manifest loading, validation, defaults, and accessors for the agent-deploy kit
// (design.md Section 4, Requirements 2.1 to 2.4 and 4.6).
//
// The Manifest is `.kiro/agent-deploy.json` under `AD_PROJECT_ROOT`. Validation has four steps,
// and every failure carries a JSON pointer:
//   1. the JSON Schema `references/manifest.schema.json` (through `schema.mjs`);
//   2. the string walk: no string except a `requests.*.body` path looks like an ARN, a URL, or a
//      12-digit number (Requirement 2.3, which the schema subset cannot express);
//   3. the key walk: every map key has a safe form, so a key such as `__proto__` is refused;
//   4. a few checks across keys: stage IDs compile as regular expressions, a name refers to a
//      Stage, endpoint, or package that exists.
// A failure message never holds a value from the Manifest, and a pointer hides any key that the
// string walk refuses.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapePointerToken, validate } from './schema.mjs';

/** The Manifest path, relative to the project root. */
export const MANIFEST_PATH = '.kiro/agent-deploy.json';

/** Where the schema lives, relative to the kit folder. */
export const SCHEMA_PATH = 'references/manifest.schema.json';

const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_WALK_DEPTH = 32;

// >! Requirement 2.3. The Manifest may not hold an ARN, a URL, or a 12-digit number (an AWS
// >! account ID). These are checked on every string and every key except a request body path.
const FORBIDDEN_STRINGS = Object.freeze([
  { re: /^arn:/i, text: 'looks like an ARN' },
  { re: /^https?:\/\//i, text: 'looks like a URL' },
  { re: /\b\d{12}\b/, text: 'holds a 12-digit number' }
]);

const NAME_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const UPPER_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;

/** Manifest maps whose keys are names, and the key pattern each map uses. */
const MAP_KEYS = Object.freeze({
  stages: NAME_KEY,
  variables: UPPER_KEY,
  names: NAME_KEY,
  endpoints: NAME_KEY,
  requests: NAME_KEY,
  logPatterns: NAME_KEY,
  namespaces: NAME_KEY,
  dimensionSets: NAME_KEY,
  keySets: NAME_KEY
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function forbiddenText(text) {
  for (const { re, text: description } of FORBIDDEN_STRINGS) {
    if (re.test(text)) {
      return description;
    }
  }
  return null;
}

function pointerOf(segments) {
  // >! A key that looks like an ARN, URL, or account ID is never echoed in a pointer.
  return segments.map((segment) => `/${forbiddenText(segment) ? '<key>' : escapePointerToken(segment)}`).join('');
}

function sanitizePointer(pointer) {
  if (pointer === '') {
    return '';
  }
  const segments = pointer.split('/').slice(1).map((token) => token.replace(/~1/g, '/').replace(/~0/g, '~'));
  return pointerOf(segments);
}

function failure(pointer, message, keyword = 'manifest') {
  return { pointer, keyword, message };
}

function isRequestBodyPath(segments) {
  return segments.length === 3 && segments[0] === 'requests' && segments[2] === 'body';
}

function walkStrings(value, segments, errors, depth) {
  if (depth > MAX_WALK_DEPTH) {
    errors.push(failure(pointerOf(segments), 'is nested too deeply', 'walk'));
    return;
  }
  if (typeof value === 'string') {
    // The body path is a file path under `.kiro/`, so a long digit run in a file name is allowed.
    const found = isRequestBodyPath(segments) ? null : forbiddenText(value);
    if (found) {
      errors.push(failure(pointerOf(segments), `is a string that ${found}`, 'walk'));
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, [...segments, String(index)], errors, depth + 1));
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      const found = forbiddenText(key);
      if (found) {
        errors.push(failure(pointerOf(segments), `has a key that ${found}`, 'walk'));
      }
      walkStrings(child, [...segments, key], errors, depth + 1);
    }
  }
}

/**
 * Walk every string and every key of a parsed Manifest and report the ones that look like an
 * ARN (`^arn:`), a URL (`^https?://`), or hold a 12-digit number (`\b\d{12}\b`). The only
 * strings exempt are the values at `requests.<id>.body`.
 *
 * @param {*} data - The parsed Manifest
 * @returns {Array<{pointer: string, keyword: string, message: string}>} One entry per refused string or key.
 *   The message names the rule and never holds the string
 * @example
 * findForbiddenStrings({ names: { a: 'arn:aws:s3:::bucket' } })[0].pointer; // '/names/a'
 */
export function findForbiddenStrings(data) {
  const errors = [];
  walkStrings(data, [], errors, 0);
  return errors;
}

function checkKeys(data, errors) {
  for (const [mapName, pattern] of Object.entries(MAP_KEYS)) {
    const map = data[mapName];
    if (isPlainObject(map) && Object.keys(map).some((key) => !pattern.test(key))) {
      errors.push(failure(`/${mapName}`, `has a key that does not match ${pattern.source}`, 'keys'));
    }
  }
}

function checkRegex(text, pointer, errors) {
  if (typeof text !== 'string') {
    return;
  }
  try {
    new RegExp(text);
  } catch {
    errors.push(failure(pointer, 'is not a valid regular expression', 'regex'));
  }
}

function checkDuplicates(items, pointer, errors) {
  if (Array.isArray(items) && new Set(items).size !== items.length) {
    errors.push(failure(pointer, 'lists the same entry twice', 'unique'));
  }
}

function checkAcrossKeys(data, errors) {
  const stages = isPlainObject(data.stages) ? data.stages : {};
  if (isPlainObject(data.stages) && Object.keys(stages).length === 0) {
    errors.push(failure('/stages', 'must define at least one Stage', 'stages'));
  }
  for (const [name, stage] of Object.entries(stages)) {
    if (isPlainObject(stage)) {
      checkRegex(stage.stageId, `${pointerOf(['stages', name])}/stageId`, errors);
    }
  }
  if (Array.isArray(data.forbiddenStageIds)) {
    data.forbiddenStageIds.forEach((text, index) => checkRegex(text, `/forbiddenStageIds/${index}`, errors));
  }
  for (const [name, variable] of Object.entries(isPlainObject(data.variables) ? data.variables : {})) {
    if (isPlainObject(variable) && Array.isArray(variable.stages)) {
      variable.stages.forEach((stageName, index) => {
        if (typeof stageName === 'string' && !Object.hasOwn(stages, stageName)) {
          errors.push(failure(`${pointerOf(['variables', name, 'stages'])}/${index}`,
            'names a Stage that is not in stages', 'reference'));
        }
      });
      checkDuplicates(variable.stages, pointerOf(['variables', name, 'stages']), errors);
    }
  }
  const endpoints = isPlainObject(data.endpoints) ? data.endpoints : {};
  const variables = isPlainObject(data.variables) ? data.variables : {};
  for (const [id, request] of Object.entries(isPlainObject(data.requests) ? data.requests : {})) {
    if (isPlainObject(request) && typeof request.endpoint === 'string' && !Object.hasOwn(endpoints, request.endpoint)) {
      errors.push(failure(`${pointerOf(['requests', id])}/endpoint`,
        'names an endpoint that is not in endpoints', 'reference'));
    }
    // >! A keyed request names a Secret variable (class `secret`). A name of class `identifier`
    // >! or `pii`, or one the Manifest does not list, is refused, so the `x-api-key` header can
    // >! only ever carry a value `secrets.mjs` reads from SSM.
    if (isPlainObject(request) && typeof request.apiKeyVariable === 'string') {
      const variable = Object.hasOwn(variables, request.apiKeyVariable) ? variables[request.apiKeyVariable] : undefined;
      if (!isPlainObject(variable) || variable.class !== 'secret') {
        errors.push(failure(`${pointerOf(['requests', id])}/apiKeyVariable`,
          'names a variable that is not a secret in variables', 'reference'));
      }
    }
  }
  if (isPlainObject(data.gate) && Array.isArray(data.gate.packages)) {
    const paths = data.gate.packages.map((entry) => (isPlainObject(entry) ? entry.path : undefined));
    checkDuplicates(paths, '/gate/packages', errors);
  }
  checkDuplicates(data.extensions, '/extensions', errors);
  checkDuplicates(data.modules, '/modules', errors);
}

let cachedSchema = null;

/**
 * Read `references/manifest.schema.json` from the kit folder. The result is cached.
 *
 * @returns {Object} The parsed schema
 * @example
 * const schema = loadSchema();
 */
export function loadSchema() {
  if (cachedSchema === null) {
    const path = fileURLToPath(new URL(`../../${SCHEMA_PATH}`, import.meta.url));
    cachedSchema = JSON.parse(readFileSync(path, 'utf8'));
  }
  return cachedSchema;
}

/**
 * Validate a parsed Manifest: the schema, the string walk, the key walk, and the checks across keys.
 *
 * @param {*} data - The parsed Manifest
 * @param {Object} [schema] - The schema (default: the kit's `manifest.schema.json`)
 * @returns {{valid: boolean, errors: Array<{pointer: string, keyword: string, message: string}>}}
 *   Every failure with its JSON pointer. Pointers hide any key that looks like an ARN, URL, or account ID
 * @example
 * const { valid, errors } = validateManifest({ kit: 'agent-deploy@1' });
 * // valid === false, errors[0].pointer === ''
 */
export function validateManifest(data, schema = loadSchema()) {
  const errors = validate(schema, data).errors.map((error) => ({
    pointer: sanitizePointer(error.pointer),
    keyword: error.keyword,
    message: error.message
  }));
  errors.push(...findForbiddenStrings(data));
  if (isPlainObject(data)) {
    checkKeys(data, errors);
    checkAcrossKeys(data, errors);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Format validation failures as output lines, one per failure, each with its JSON pointer.
 *
 * @param {Array<{pointer: string, message: string}>} errors - Failures from {@link validateManifest}
 * @returns {Array<string>} Lines such as `manifest /caps/requestsPerStageHour: is above 60`
 * @example
 * describeErrors([{ pointer: '/caps', message: 'must be of type object' }]);
 * // ['manifest /caps: must be of type object']
 */
export function describeErrors(errors) {
  return errors.map((error) => `manifest ${error.pointer === '' ? '(root)' : error.pointer}: ${error.message}`);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/**
 * Apply the defaults for every optional key. The input is not changed.
 *
 * @param {Object} data - A Manifest that passed {@link validateManifest}
 * @returns {Object} A new object with each optional key present. Defaults: empty lists and maps;
 *   `modules` is `['core']`; `hookMode` is `observe`; `caps` is 45 requests per Stage hour and
 *   3 corrective pushes; `gate.environments` is `['TEST', 'PROD']`
 * @example
 * applyDefaults({ ...manifest }).hookMode; // 'observe' when the Manifest omits it
 */
export function applyDefaults(data) {
  const copy = structuredClone(data);
  return {
    ...copy,
    neverTouchRemotes: copy.neverTouchRemotes ?? [],
    forbiddenStageIds: copy.forbiddenStageIds ?? [],
    overrides: copy.overrides ?? [],
    ssmRoots: copy.ssmRoots ?? [],
    names: copy.names ?? {},
    endpoints: copy.endpoints ?? {},
    requests: copy.requests ?? {},
    gate: { environments: ['TEST', 'PROD'], ...(copy.gate ?? { packages: [] }) },
    knownFlakes: copy.knownFlakes ?? [],
    logPatterns: copy.logPatterns ?? {},
    caps: { requestsPerStageHour: 45, correctivePushes: 3, ...(copy.caps ?? {}) },
    extensions: copy.extensions ?? [],
    namespaces: copy.namespaces ?? {},
    dimensionSets: copy.dimensionSets ?? {},
    keySets: copy.keySets ?? {},
    modules: copy.modules ?? ['core'],
    hookMode: copy.hookMode ?? 'observe'
  };
}

/**
 * A validated Manifest with its defaults applied. Every value is frozen. Build one with
 * {@link loadManifest} or, after {@link validateManifest} passed, with `new Manifest(data)`.
 *
 * @example
 * const result = loadManifest({ projectRoot });
 * if (result.ok) {
 *   result.manifest.stageNames(); // ['test', 'beta']
 * }
 */
export class Manifest {
  #data;
  #stageIds;
  #forbidden;

  /**
   * @param {Object} data - A parsed Manifest that passed {@link validateManifest}
   */
  constructor(data) {
    this.#data = deepFreeze(applyDefaults(data));
    this.#stageIds = new Map(Object.entries(this.#data.stages).map(([name, stage]) => [name, new RegExp(stage.stageId)]));
    this.#forbidden = this.#data.forbiddenStageIds.map((text) => new RegExp(text));
  }

  /** @returns {Object} The whole Manifest with defaults applied (frozen) */
  get data() {
    return this.#data;
  }

  /** @returns {string} The kit value, `agent-deploy@<major>` */
  get kit() {
    return this.#data.kit;
  }

  /** @returns {number} The major version in `kit` */
  get kitMajor() {
    return Number(this.#data.kit.split('@')[1]);
  }

  /** @returns {Object.<string, string>} Template name and major version for `pipeline`, `network`, `storage` */
  get templates() {
    return this.#data.templates;
  }

  /** @returns {string} The remote the kit may push to */
  get pushRemote() {
    return this.#data.pushRemote;
  }

  /** @returns {Array<string>} Remotes the kit must never touch */
  get neverTouchRemotes() {
    return this.#data.neverTouchRemotes;
  }

  /** @returns {string} The development branch */
  get devBranch() {
    return this.#data.devBranch;
  }

  /** @returns {Object.<string, string>} The Manifest `variables` map */
  get variables() {
    return this.#data.variables;
  }

  /** @returns {Array<string>} Stage-file names that may still appear as overrides */
  get overrides() {
    return this.#data.overrides;
  }

  /** @returns {Array<string>} Allowed SSM roots, each like `/DEV/` */
  get ssmRoots() {
    return this.#data.ssmRoots;
  }

  /** @returns {Object.<string, string>} Project name patterns (Expressions with `${PREFIX}` and so on) */
  get names() {
    return this.#data.names;
  }

  /** @returns {Object.<string, {sources: Array<string>, path: string}>} Endpoints */
  get endpoints() {
    return this.#data.endpoints;
  }

  /**
   * @returns {Object.<string, {endpoint: string, method: string, body?: string, apiKeyVariable?: string}>}
   *   Requests. `apiKeyVariable` is the name of the Secret whose value goes into an `x-api-key` header
   */
  get requests() {
    return this.#data.requests;
  }

  /** @returns {{environments: Array<string>, packages: Array<Object>}} The gate settings */
  get gate() {
    return this.#data.gate;
  }

  /** @returns {Array<{file: string, seed: number}>} Known flaky test files and seeds */
  get knownFlakes() {
    return this.#data.knownFlakes;
  }

  /** @returns {Object.<string, Array<string>>} Named log pattern sets */
  get logPatterns() {
    return this.#data.logPatterns;
  }

  /** @returns {{requestsPerStageHour: number, correctivePushes: number}} Caps */
  get caps() {
    return this.#data.caps;
  }

  /** @returns {Array<string>} Extension names */
  get extensions() {
    return this.#data.extensions;
  }

  /** @returns {Object.<string, string>} CloudWatch namespaces by ID */
  get namespaces() {
    return this.#data.namespaces;
  }

  /** @returns {Object.<string, Array<{name: string, value: string}>>} Dimension sets by ID */
  get dimensionSets() {
    return this.#data.dimensionSets;
  }

  /** @returns {Object.<string, Array<string>>} Lambda environment key sets by ID */
  get keySets() {
    return this.#data.keySets;
  }

  /** @returns {Array<string>} The enabled operation modules */
  get modules() {
    return this.#data.modules;
  }

  /** @returns {string} `observe` or `enforce` */
  get hookMode() {
    return this.#data.hookMode;
  }

  /**
   * @param {string} name - A module name
   * @returns {boolean} Whether the Manifest enables the module
   */
  hasModule(name) {
    return this.#data.modules.includes(name);
  }

  /** @returns {Array<string>} Stage names in Manifest order */
  stageNames() {
    return Object.keys(this.#data.stages);
  }

  /**
   * @param {string} name - A Stage name
   * @returns {boolean} Whether the Manifest defines the Stage
   */
  hasStage(name) {
    return typeof name === 'string' && Object.hasOwn(this.#data.stages, name);
  }

  /**
   * @param {string} name - A Stage name
   * @returns {{name: string, branch: string, file: string, stageId: string, deployEnvironment: string}} The Stage
   * @throws {RangeError} When the Stage is not in the Manifest
   */
  stage(name) {
    if (!this.hasStage(name)) {
      throw new RangeError('unknown stage');
    }
    return Object.freeze({ name, ...this.#data.stages[name] });
  }

  /**
   * Check a `STAGE_ID` value against the Stage's pattern and the forbidden patterns.
   *
   * @param {string} name - A Stage name
   * @param {string} value - The `STAGE_ID` read from the Stage file
   * @returns {{matches: boolean, forbidden: boolean}} Whether the Stage's pattern matches, and
   *   whether any `forbiddenStageIds` pattern matches
   * @example
   * manifest.checkStageId('test', 'test'); // { matches: true, forbidden: false }
   */
  checkStageId(name, value) {
    const pattern = this.#stageIds.get(name);
    return {
      matches: pattern !== undefined && pattern.test(value),
      forbidden: this.#forbidden.some((regex) => regex.test(value))
    };
  }

  /**
   * @param {string} cls - `identifier`, `secret`, or `pii`
   * @returns {Array<string>} Variable names of that class
   */
  variableNames(cls) {
    return Object.entries(this.#data.variables).filter(([, variable]) => variable.class === cls).map(([name]) => name);
  }

  /**
   * @param {string} name - A variable name
   * @returns {Array<string>} The Stages the variable applies to. A variable with no `stages` applies to every Stage
   */
  variableStages(name) {
    const variable = this.#data.variables[name];
    return variable?.stages ?? this.stageNames();
  }

  /**
   * Build the Manifest view that `args.mjs` reads: for each Manifest-keyed argument type, the
   * keys it accepts. `package` holds each gate package's `path`.
   *
   * @returns {{package: Array<string>, requestId: Array<string>, patternSet: Array<string>,
   *   extension: Array<string>, namespaceId: Array<string>, dimensionSetId: Array<string>,
   *   keySetId: Array<string>}} Frozen arrays of keys
   * @example
   * validateArg('requestId', 'discover', { manifest: manifest.view() });
   */
  view() {
    return Object.freeze({
      package: Object.freeze(this.#data.gate.packages.map((entry) => entry.path)),
      requestId: Object.freeze(Object.keys(this.#data.requests)),
      patternSet: Object.freeze(Object.keys(this.#data.logPatterns)),
      extension: Object.freeze([...this.#data.extensions]),
      namespaceId: Object.freeze(Object.keys(this.#data.namespaces)),
      dimensionSetId: Object.freeze(Object.keys(this.#data.dimensionSets)),
      keySetId: Object.freeze(Object.keys(this.#data.keySets))
    });
  }
}

function loadFailure(message) {
  return { ok: false, errors: [failure('', message, 'load')], manifest: null };
}

/**
 * Load `.kiro/agent-deploy.json` from the project root, validate it, and apply defaults.
 *
 * @param {Object} [options] - Options
 * @param {string} [options.projectRoot] - The project root (default `AD_PROJECT_ROOT`)
 * @param {Object} [options.schema] - The schema (default: the kit's `manifest.schema.json`)
 * @returns {{ok: boolean, errors: Array<{pointer: string, keyword: string, message: string}>, manifest: (Manifest|null)}}
 *   `ok` is true with a {@link Manifest} and no errors. Otherwise `manifest` is null and `errors`
 *   lists each failing JSON pointer. A missing file, an oversize file, and invalid JSON are
 *   reported at the root pointer, without the parser's message (it can quote file text)
 * @example
 * const result = loadManifest({ projectRoot: '/work/project' });
 * if (!result.ok) {
 *   describeErrors(result.errors).forEach((line) => process.stdout.write(`${line}\n`));
 * }
 */
export function loadManifest({ projectRoot = process.env.AD_PROJECT_ROOT, schema } = {}) {
  if (typeof projectRoot !== 'string' || projectRoot === '') {
    return loadFailure('AD_PROJECT_ROOT is not set');
  }
  const path = join(projectRoot, MANIFEST_PATH);
  let text;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) {
      return loadFailure(`${MANIFEST_PATH} is not a file`);
    }
    if (stat.size > MAX_MANIFEST_BYTES) {
      return loadFailure(`${MANIFEST_PATH} is larger than ${MAX_MANIFEST_BYTES} bytes`);
    }
    text = readFileSync(path, 'utf8');
  } catch {
    return loadFailure(`${MANIFEST_PATH} was not found or could not be read`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return loadFailure(`${MANIFEST_PATH} is not valid JSON`);
  }
  const { valid, errors } = validateManifest(data, schema);
  if (!valid) {
    return { ok: false, errors, manifest: null };
  }
  return { ok: true, errors: [], manifest: new Manifest(data) };
}
