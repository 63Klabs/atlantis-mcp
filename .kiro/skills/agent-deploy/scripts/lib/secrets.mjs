// Secrets from SSM Parameter Store (design.md Section 6, Requirement 4).
//
// `withSecret(name, fn)` reads one Secret when an operation needs it, hands the value to `fn`, and
// drops it. The value:
//   - is read with `ssm get-parameter --with-decryption` through the AWS layer (lib/aws.mjs), whose
//     stdout stays in memory;
//   - is never cached, so every call reads again;
//   - is registered with the masker only while `fn` runs (and removed in `finally`), so a line that
//     holds it prints as `${NAME}`. A `pii` Secret also withholds any line with its local part;
//   - never reaches argv (only the path does, and paths are not secret, Requirement 3.4), a file,
//     or the environment. `request.mjs` gives it to `curl` through stdin (task 2.7).
//
// Order of the checks, all before the AWS call (P8):
//   1. the name is a defined Secret reference of this Stage;
//   2. the path is under an SSM root and matches the path rules (`checkSecretPath`);
//   3. the path has no `TEST` or `PROD` segment in any letter case (Requirement 4.6).
//
// Failures are `SecretError`, which holds the text after `STOP: ` (never a value) and the exit code:
//   1 for the checks above   `<NAME> is not defined`, `<NAME> is not an allowed SSM path`,
//                            `<NAME> path is for deployed applications`
//   3 for the read           `secret <NAME> unavailable (<error code>|not SecureString)`
import { AwsCallError, AwsError, AwsRefusedError, AwsTimeoutError } from './aws.mjs';
import { currentMask } from './mask.mjs';
import { checkSecretPath } from './stagefile.mjs';

/** The fixed `--query` of the read (design.md Section 6). */
export const SECRET_QUERY = 'Parameter.[Type,Value]';

/** The parameter type a Secret must have. */
export const SECURE_STRING = 'SecureString';

// Variable names, as in Stage files.
const NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,127}$/;

// >! Requirement 4.6. A path segment equal to TEST or PROD (any letter case) is for deployed
// >! applications only. The segment is compared whole, so `/DEV/contest/KEY` is allowed.
const DEPLOYED_SEGMENTS = Object.freeze(['test', 'prod']);

/**
 * A Secret could not be used. `stopText` follows `STOP: ` and never holds a value or an ARN.
 */
export class SecretError extends Error {
  /**
   * @param {string} stopText - The text after `STOP: `
   * @param {number} exitCode - 1 for a refused reference or path, 3 for a failed read
   * @example
   * throw new SecretError('secret API_KEY unavailable (ParameterNotFound)', 3);
   */
  constructor(stopText, exitCode) {
    super(stopText);
    this.name = 'SecretError';
    this.stopText = stopText;
    this.exitCode = exitCode;
  }
}

/**
 * Check whether a path has a segment equal to `TEST` or `PROD`, in any letter case.
 *
 * @param {string} path - An SSM path
 * @returns {boolean} `true` when a whole segment is `test` or `prod` ignoring case
 * @example
 * hasDeployedSegment('/DEV/app/Prod/KEY'); // true
 * hasDeployedSegment('/DEV/contest/KEY'); // false
 */
export function hasDeployedSegment(path) {
  return String(path).split('/').some((segment) => DEPLOYED_SEGMENTS.includes(segment.toLowerCase()));
}

// The printable label of a name in a STOP line: valid names only, so a bad name never prints.
function label(name) {
  return typeof name === 'string' && NAME_PATTERN.test(name) ? name : '<invalid>';
}

// The error code of a failed call, from the AWS layer's own classes. Never the message.
function codeOf(error) {
  if (error instanceof AwsError) {
    return error.code;
  }
  if (error instanceof AwsTimeoutError) {
    return 'Timeout';
  }
  if (error instanceof AwsRefusedError) {
    return 'NotAllowed';
  }
  return 'Unknown';
}

/**
 * Create `withSecret` for one operation of one Stage.
 *
 * @param {Object} options - Options
 * @param {{call: function(string, string, string, Array<string>, Object=): Promise<*>}} options.aws - The AWS layer of the running operation (`createAws`). The operation's registry entry must declare `ssm:GetParameter`
 * @param {Map<string, {class: string, path: string}>} options.references - The Stage's Secret references from the Stage file (`ssm:` paths, class `secret` or `pii`)
 * @param {Array<string>} options.ssmRoots - The Manifest's SSM roots, each like `/DEV/`
 * @param {function(): ({addValue: function, removeValue: function, hasValue: function}|null)} [options.getMask=currentMask] - Returns the installed masker (tests pass their own)
 * @returns {{withSecret: function(string, function(string): *): Promise<*>}} The function pair
 * @example
 * const { withSecret } = createSecrets({ aws, references: stage.references, ssmRoots: manifest.ssmRoots });
 * const status = await withSecret('MCP_API_KEY', (value) => sendRequest(value));
 */
export function createSecrets({ aws, references, ssmRoots, getMask = currentMask }) {
  // How many `withSecret` calls hold each name right now, so a nested call for the same name does
  // not remove the masker entry of the outer call.
  const held = new Map();

  /**
   * Read a Secret, call `fn` with its value, and drop the value.
   *
   * @param {string} name - The variable name of the Secret (`^[A-Z][A-Z0-9_]*$`), as in the Stage file
   * @param {function(string): *} fn - Receives the value. Its result, or its error, passes through
   * @returns {Promise<*>} What `fn` returns
   * @throws {SecretError} Exit 1 when the name is not a Secret of this Stage, or the path is outside
   *   the roots or has a `TEST` or `PROD` segment (before any AWS call). Exit 3 when the read fails or
   *   the parameter is not a `SecureString`
   * @example
   * await withSecret('MCP_API_KEY', async (value) => { await send(value); });
   */
  async function withSecret(name, fn) {
    const shown = label(name);
    // >! Checks 1 to 3 run before any AWS call (P8).
    const reference = shown === '<invalid>' || !(references instanceof Map) ? undefined : references.get(name);
    if (reference === undefined) {
      throw new SecretError(`${shown} is not defined`, 1);
    }
    if (!Array.isArray(ssmRoots) || !checkSecretPath(reference.path, ssmRoots)) {
      throw new SecretError(`${shown} is not an allowed SSM path`, 1);
    }
    if (hasDeployedSegment(reference.path)) {
      throw new SecretError(`${shown} path is for deployed applications`, 1);
    }

    let result;
    try {
      // >! The path is on the command line, the value never is. `aws.mjs` returns stdout to memory only.
      result = await aws.call('core', 'ssm', 'get-parameter',
        ['--name', reference.path, '--with-decryption'], { query: SECRET_QUERY });
    } catch (error) {
      if (error instanceof AwsCallError) {
        throw new SecretError(`secret ${shown} unavailable (${codeOf(error)})`, 3);
      }
      throw error;
    }

    if (!Array.isArray(result) || result.length !== 2 || typeof result[0] !== 'string' || typeof result[1] !== 'string') {
      throw new SecretError(`secret ${shown} unavailable (InvalidResponse)`, 3);
    }
    const [type, value] = result;
    // >! A plain String or StringList parameter is not stored encrypted: refuse it.
    if (type !== SECURE_STRING) {
      throw new SecretError(`secret ${shown} unavailable (not SecureString)`, 3);
    }
    if (value === '') {
      throw new SecretError(`secret ${shown} unavailable (InvalidResponse)`, 3);
    }

    const mask = getMask();
    const count = held.get(name) ?? 0;
    // >! Register before `fn` runs, so any line `fn` prints already hides the value.
    mask?.addValue(name, value, { pii: reference.class === 'pii' });
    held.set(name, count + 1);
    try {
      return await fn(value);
    } finally {
      const remaining = (held.get(name) ?? 1) - 1;
      if (remaining <= 0) {
        held.delete(name);
        mask?.removeValue(name);
      } else {
        held.set(name, remaining);
      }
    }
  }

  return { withSecret };
}
