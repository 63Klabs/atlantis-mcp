// One HTTPS request through `curl` for the agent-deploy kit (design.md Sections 6 and 12,
// Requirements 4.2 and 8.1).
//
// `curl` is started with an argument array (no shell). A Secret reaches it only as a `header`
// line of the config that is written to its stdin (`--config -`), never in argv, the environment,
// or a file. The response body goes to a temporary file in a private directory that is removed in
// a `finally` block, and only the status code and curl's exit code come back.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Seconds curl waits for the whole request (Requirement 8.1). */
export const CURL_MAX_TIME_SECONDS = 30;
/** Milliseconds before the kit kills a curl that ignores `--max-time`. */
export const CURL_KILL_AFTER_MS = (CURL_MAX_TIME_SECONDS + 10) * 1000;
/** The status curl reports when it got no response. */
export const NO_RESPONSE_CODE = '000';
/** The `curl_exit` printed when the kit killed curl after its own timer ran out. */
export const CURL_KILLED_EXIT = 124;
/** The `curl_exit` printed when `curl` is not installed. */
export const CURL_MISSING_EXIT = 127;
/** The `Accept` header every request sends, as the earlier `discover_post` did. */
export const ACCEPT_HEADER = 'Accept: application/json, text/event-stream';
/** The `Content-Type` header of a request with a body. */
export const CONTENT_TYPE_HEADER = 'Content-Type: application/json';
/** The header a keyed request puts its Secret in. */
export const KEY_HEADER_NAME = 'x-api-key';

// >! HTTPS only, and a plain host, optional port, and path. The allowlist also keeps a value from
// >! adding curl options or a second URL.
const HTTPS_URL = /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~/-]{0,199})?$/;
const STATUS_CODE = /^[0-9]{3}$/;
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;

/**
 * Check that a URL is an `https://` URL of the plain form the kit sends to (Requirement 8.1).
 *
 * @param {string} url - The URL
 * @returns {boolean} `true` for `https://host[:port][/path]`, `false` for anything else
 * @example
 * isHttpsUrl('https://api.example.com/mcp/v1'); // true
 * isHttpsUrl('http://api.example.com/mcp/v1'); // false
 */
export function isHttpsUrl(url) {
  return typeof url === 'string' && HTTPS_URL.test(url);
}

/**
 * Escape a value for a double-quoted string in a curl config. Backslash and double quote get a
 * backslash. A control character cannot be escaped safely (a newline would start a new config
 * line), so it is refused.
 *
 * @param {string} value - The text, for example a Secret
 * @returns {string} The escaped text
 * @throws {RangeError} When the value holds a control character (the message never holds the value)
 * @example
 * curlConfigEscape('a"b'); // 'a\\"b'
 */
export function curlConfigEscape(value) {
  if (typeof value !== 'string' || CONTROL_CHARACTER.test(value)) {
    throw new RangeError('value cannot be written to a curl config');
  }
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Build the curl config text written to stdin: one `header` line for the key, or nothing.
 *
 * @param {(string|null)} keyValue - The Secret for the `x-api-key` header, or `null` for no key
 * @returns {string} The config text
 * @throws {RangeError} When the key holds a control character
 * @example
 * buildCurlConfig(null); // ''
 */
export function buildCurlConfig(keyValue) {
  if (keyValue === null) {
    return '';
  }
  return `header = "${KEY_HEADER_NAME}: ${curlConfigEscape(keyValue)}"\n`;
}

/**
 * Build the curl argument array of design.md Section 6. Nothing here holds a Secret.
 *
 * @param {Object} input - The request
 * @param {string} input.url - An `https://` URL (checked with {@link isHttpsUrl})
 * @param {string} input.method - `GET` or `POST`
 * @param {string} input.outputPath - Where curl writes the response body
 * @param {(string|null)} [input.dataFile=null] - A file whose content is the request body
 * @returns {Array<string>} The arguments after `curl`
 * @throws {RangeError} When the URL is not `https://` or the method is not `GET` or `POST`
 * @example
 * buildCurlArgs({ url: 'https://api.example.com/mcp/v1', method: 'POST', outputPath: '/tmp/x/body' });
 */
export function buildCurlArgs({ url, method, outputPath, dataFile = null }) {
  if (!isHttpsUrl(url)) {
    throw new RangeError('url is not an https URL');
  }
  if (method !== 'GET' && method !== 'POST') {
    throw new RangeError('method is not allowed');
  }
  const args = [
    // >! Must be the first argument: ignore ~/.curlrc, which could add options or a proxy.
    '--disable',
    '--config', '-',
    '--silent', '--show-error',
    '--max-time', String(CURL_MAX_TIME_SECONDS),
    // >! HTTPS only, and never follow a redirect to another host.
    '--proto', '=https',
    '--max-redirs', '0',
    '--request', method,
    '--header', ACCEPT_HEADER
  ];
  if (dataFile !== null) {
    args.push('--header', CONTENT_TYPE_HEADER, '--data-binary', `@${dataFile}`);
  }
  args.push('--output', outputPath, '--write-out', '%{http_code}', url);
  return args;
}

// >! curl gets only what it needs. No AWS_*, no proxy variables, no Stage value.
function curlEnv(env) {
  const out = {};
  for (const name of ['PATH', 'HOME', 'LANG', 'TMPDIR']) {
    if (typeof env[name] === 'string') {
      out[name] = env[name];
    }
  }
  return out;
}

function runCurl(spawnFn, args, config, env) {
  return new Promise((resolvePromise) => {
    let settled = false;
    let stdout = '';
    let timer = null;
    const finish = (httpCode, curlExit) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolvePromise({ httpCode: STATUS_CODE.test(httpCode) ? httpCode : NO_RESPONSE_CODE, curlExit });
    };
    let child;
    try {
      // >! Argument array and no shell. stderr is discarded: curl's error text can name the host.
      child = spawnFn('curl', args, { env: curlEnv(env), stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      finish(NO_RESPONSE_CODE, CURL_MISSING_EXIT);
      return;
    }
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(NO_RESPONSE_CODE, CURL_KILLED_EXIT);
    }, CURL_KILL_AFTER_MS);
    child.on('error', (error) => finish(NO_RESPONSE_CODE, error?.code === 'ENOENT' ? CURL_MISSING_EXIT : 126));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 16) {
        stdout += chunk;
      }
    });
    child.on('close', (code) => finish(stdout.trim(), typeof code === 'number' ? code : CURL_KILLED_EXIT));
    child.stdin?.on('error', () => {});
    // >! The Secret travels on stdin only.
    child.stdin?.end(config);
  });
}

/**
 * Send one request and return its status code and curl's exit code.
 *
 * The response body is written to a file in a private temporary directory and removed in a
 * `finally` block, whether curl succeeds, fails, or the call throws (Requirement 8.1). A request
 * body (`dataFile`) is the caller's file and is never touched.
 *
 * @param {Object} input - The request
 * @param {string} input.url - An `https://` URL
 * @param {string} input.method - `GET` or `POST`
 * @param {(string|null)} [input.dataFile=null] - A file whose content is the request body
 * @param {(string|null)} [input.keyValue=null] - A Secret for the `x-api-key` header (stdin only)
 * @param {Object} [options] - Options (tests)
 * @param {function} [options.spawnFn] - Replaces `child_process.spawn`
 * @param {Object.<string, string>} [options.env=process.env] - Where `PATH`, `HOME`, `LANG`, and `TMPDIR` come from
 * @returns {Promise<{httpCode: string, curlExit: number}>} Three digits (`000` when there was no
 *   response) and curl's exit code (`124` when the kit killed it, `127` when curl is missing)
 * @throws {RangeError} For a URL that is not `https://`, a method that is not allowed, or a key
 *   with a control character. No process has started when this is thrown
 * @example
 * const { httpCode, curlExit } = await sendRequest({ url: 'https://api.example.com/mcp/v1', method: 'GET' });
 */
export async function sendRequest({ url, method, dataFile = null, keyValue = null }, { spawnFn = spawn, env = process.env } = {}) {
  const config = buildCurlConfig(keyValue);
  // mkdtemp creates the directory at mode 0700 under TMPDIR (the Shim sets it).
  const dir = mkdtempSync(join(env.TMPDIR ? env.TMPDIR : tmpdir(), 'ad-request-'));
  try {
    const args = buildCurlArgs({ url, method, outputPath: join(dir, 'response'), dataFile });
    return await runCurl(spawnFn, args, config, env);
  } finally {
    // >! The response body never outlives the call.
    rmSync(dir, { recursive: true, force: true });
  }
}
