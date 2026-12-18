// Masking for the agent-deploy kit (design.md Section 9, Requirements 5.6 and 13).
//
// Every line the kit prints passes through the function `createMask` builds. The order is:
//   1. value replacements, in one pass, longest value first: Stage values and held Secrets as
//      `${NAME}`, Derived names as their Expressions;
//   2. the fixed patterns: JWT, IPv4, 12-digit number, and key/token/secret runs;
//   3. the PII line rule: a line that holds the local part of a `pii` Secret is withheld.
//
// Every pattern is bounded and has no nested quantifier, so the work grows linearly with the
// input. The one place a plain `eyJ...` pattern would grow quadratically (a long run of `eyJ`
// starts) is closed by a lookbehind, see FIXED_PATTERNS.

import { setMask } from './output.mjs';

/** The text that replaces a line holding the local part of a `pii` Secret. */
export const PII_WITHHELD = 'line withheld (pii)';

// Variable names, as in Stage files: upper snake case.
const NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const REGEXP_SPECIALS = /[.*+?^${}()|[\]\\]/g;

/**
 * The fixed patterns, applied in this order after the value replacements. `replacement` is a
 * `String.prototype.replace` replacement string.
 *
 * @type {ReadonlyArray<{name: string, regex: RegExp, replacement: string}>}
 */
export const FIXED_PATTERNS = Object.freeze([
  // >! The lookbehind lets a match start only at the beginning of a run of token characters, so
  // >! input such as `eyJeyJeyJ...` is scanned once, not once per `eyJ`. Without it the cost is
  // >! quadratic in the length of the run.
  Object.freeze({
    name: 'jwt',
    regex: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    replacement: '<jwt>'
  }),
  Object.freeze({
    name: 'ipv4',
    regex: /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g,
    replacement: '<ip>'
  }),
  Object.freeze({
    name: 'account-id',
    regex: /\b\d{12}\b/g,
    replacement: '<account-id>'
  }),
  // JavaScript has no inline (?i), so the `i` flag stands in for it.
  Object.freeze({
    name: 'key-token-secret',
    regex: /(key|token|secret)([^A-Za-z0-9]{1,3})[A-Za-z0-9]{20,}/gi,
    replacement: '$1$2<redacted>'
  })
]);

function escapeRegExp(text) {
  return text.replace(REGEXP_SPECIALS, '\\$&');
}

function assertName(name) {
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    // >! The offending name is not echoed.
    throw new RangeError('invalid variable name');
  }
}

function assertValue(value) {
  if (typeof value !== 'string') {
    // >! The offending value is not echoed.
    throw new TypeError('value must be a string');
  }
}

// The local part of an email address: the text before the last `@`. A value with no `@`, or
// with nothing before it, is used whole.
function localPartOf(value) {
  const at = value.lastIndexOf('@');
  return at > 0 ? value.slice(0, at) : value;
}

/**
 * The masking function and the calls that change what it masks.
 *
 * @typedef {function(string): string} Masker
 * @property {function(string, string, {pii?: boolean}=): boolean} addValue - Register a Stage value
 *   or held Secret under a variable name. `pii: true` also withholds lines that hold the value's
 *   local part. Returns `false` and registers nothing for an empty value.
 * @property {function(string): boolean} removeValue - Forget the value registered under a name
 *   (its PII rule too). Returns whether the name was registered
 * @property {function(string, string): boolean} addDerived - Register a Derived name's value and
 *   its Expression. Returns `false` for an empty value
 * @property {function(string): boolean} hasValue - Whether a variable name is registered
 */

/**
 * Build a masking function.
 *
 * Value replacements run in one pass with the longest value first, so a value that contains
 * another value is replaced whole. When a Derived name and a Stage value are the same text, the
 * Derived name's Expression wins. Replacements are literal: the text a value is replaced with is
 * never searched again for values.
 *
 * @param {Object} [options] - Options
 * @param {Object.<string, string>} [options.values={}] - Stage values by variable name. Empty
 *   values are ignored
 * @param {ReadonlyArray<{value: string, expression: string}>} [options.derived=[]] - Derived names,
 *   for example `Naming#entries`
 * @returns {Masker} The masking function with `addValue`, `removeValue`, `addDerived`, and
 *   `hasValue` attached
 * @throws {RangeError} When a variable name is not upper snake case
 * @throws {TypeError} When a value is not a string
 * @example
 * const mask = createMask({ values: { PREFIX: 'acme' }, derived: naming.entries });
 * mask('acme-app-test-Build'); // '${PREFIX}-${PROJECT_ID}-${STAGE_ID}-Build' once those are registered
 * mask.addValue('CONTACT_EMAIL', 'jane@example.org', { pii: true });
 */
export function createMask({ values = {}, derived = [] } = {}) {
  const derivedByValue = new Map();
  const heldByName = new Map();
  let compiled = null;

  function addDerived(value, expression) {
    assertValue(value);
    assertValue(expression);
    if (value === '') {
      return false;
    }
    derivedByValue.set(value, expression);
    compiled = null;
    return true;
  }

  function addValue(name, value, { pii = false } = {}) {
    assertName(name);
    assertValue(value);
    if (value === '') {
      return false;
    }
    heldByName.set(name, { value, local: pii ? localPartOf(value).toLowerCase() : '' });
    compiled = null;
    return true;
  }

  function removeValue(name) {
    const removed = heldByName.delete(name);
    if (removed) {
      compiled = null;
    }
    return removed;
  }

  function hasValue(name) {
    return heldByName.has(name);
  }

  // Built again only after a registration changes.
  function compile() {
    const replacementFor = new Map();
    for (const [value, expression] of derivedByValue) {
      replacementFor.set(value, expression);
    }
    for (const [name, held] of heldByName) {
      if (!replacementFor.has(held.value)) {
        replacementFor.set(held.value, `\${${name}}`);
      }
    }
    // >! Longest first, so a value that contains another value is replaced whole.
    const ordered = [...replacementFor.keys()].sort((a, b) => b.length - a.length);
    const regex = ordered.length > 0 ? new RegExp(ordered.map(escapeRegExp).join('|'), 'g') : null;
    const piiLocals = [...new Set([...heldByName.values()].map((held) => held.local).filter(Boolean))];
    compiled = { regex, replacementFor, piiLocals };
    return compiled;
  }

  /**
   * Mask text.
   *
   * @param {string} text - Text to print
   * @returns {string} The masked text
   */
  function mask(text) {
    const { regex, replacementFor, piiLocals } = compiled ?? compile();
    let out = String(text);
    if (regex) {
      // A function replacer keeps the replacement literal (no `$` handling).
      out = out.replace(regex, (match) => replacementFor.get(match));
    }
    for (const pattern of FIXED_PATTERNS) {
      out = out.replace(pattern.regex, pattern.replacement);
    }
    if (piiLocals.length === 0) {
      return out;
    }
    // >! A line that holds the local part of a pii Secret is withheld whole, whatever else it holds.
    return out
      .split('\n')
      .map((outLine) => {
        const lower = outLine.toLowerCase();
        return piiLocals.some((local) => lower.includes(local)) ? PII_WITHHELD : outLine;
      })
      .join('\n');
  }

  for (const [name, value] of Object.entries(values)) {
    addValue(name, value);
  }
  for (const entry of derived) {
    addDerived(entry.value, entry.expression);
  }

  return Object.assign(mask, { addValue, removeValue, addDerived, hasValue });
}

let installed = null;

/**
 * Build a masking function and make it the one `output.mjs` uses for every printed line.
 *
 * @param {Object} [options] - The options of {@link createMask}
 * @returns {Masker} The installed masking function
 * @example
 * const mask = installMask({ values: stageValues, derived: naming.entries });
 * line('account 111111111111'); // prints: account <account-id>
 */
export function installMask(options) {
  installed = createMask(options);
  setMask(installed);
  return installed;
}

/**
 * The masking function {@link installMask} installed, so code that holds a Secret can register
 * it while it is held (`secrets.mjs` does this inside `withSecret`).
 *
 * @returns {(Masker|null)} The installed masking function, or `null` when none is installed
 * @example
 * currentMask()?.addValue('API_KEY', value);
 */
export function currentMask() {
  return installed;
}

/**
 * Remove the installed masking function; `output.mjs` goes back to printing text unchanged.
 *
 * @returns {void}
 */
export function uninstallMask() {
  installed = null;
  setMask(null);
}
