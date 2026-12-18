// Module `traffic` of the agent-deploy kit (design.md Sections 2 and 12, Requirement 8.1 to 8.3).
//
// One operation: `<stage> request <request-id>`. The registry gives it the Stage lock, so the
// count of this hour's requests and the append of the new one cannot interleave with another
// `request` for the same Stage (Requirement 5.7). The steps are those of design.md Section 12:
//   1. Resolve the endpoint URL and refuse anything but `https://`.
//   2. Count this UTC hour's lines in `requests-<stage>.log` and refuse at the cap.
//   3. Write sha256(host) to `hosts.sha256`.
//   4. Send the request with `lib/request.mjs`.
//   5. Record `<utc> <stage> <request-id> http=<code> curl_exit=<n>`.
//   6. Add `note: origin protection` to the printed line for a 401 or 403 from an `execute-api`
//      host when the network stack's `ApiOriginProtection` parameter is `true`.
//
// Context used (set by ad.mjs for a Stage operation): `ctx.manifest`, `ctx.naming`, `ctx.stageName`,
// `ctx.projectRoot`, and `ctx.withSecret` (only for a keyed request). Tests may also set
// `ctx.now()` (replaces `Date.now`) and `ctx.spawn` (replaces `child_process.spawn`).
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EXIT_OK, EXIT_STOP, line, stop } from '../lib/output.mjs';
import { isHttpsUrl, sendRequest } from '../lib/request.mjs';
import {
  appendRunRootLine, currentRunId, getStateValue, readRunRootLines, requestLogName, setStateValue
} from '../lib/state.mjs';
import { formatUtc } from '../lib/time.mjs';

/** The file that holds the hashes of the endpoint hosts, under `.agent-run/`. */
export const HOSTS_FILE = 'hosts.sha256';
/** Largest request body file the kit sends, in bytes. */
export const MAX_BODY_BYTES = 64 * 1024;
/** The text added to the printed line (Requirement 8.3). */
export const ORIGIN_NOTE = 'note: origin protection';

// A line of the request log. The hour is captured so the count never parses anything else.
const LOG_LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}):\d{2}:\d{2}Z [a-z][a-z0-9-]{0,30} [A-Za-z][A-Za-z0-9_-]{0,63} http=\d{3} curl_exit=\d{1,3}$/;
const EXECUTE_API_HOST = /^[A-Za-z0-9-]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?(?::[0-9]{1,5})?$/;
const FIVE_XX = /^5\d\d$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * The `YYYY-MM-DDTHH` prefix of the UTC hour that contains a time.
 *
 * @param {number} ms - Epoch milliseconds
 * @returns {string} For example `2026-12-16T10`
 * @example
 * hourOf(Date.UTC(2026, 11, 16, 10, 30)); // '2026-12-16T10'
 */
export function hourOf(ms) {
  return formatUtc(ms).slice(0, 13);
}

/**
 * Count the request-log lines that fall in the UTC hour of `ms`. A line that does not have the
 * log format is not counted, so stray text cannot raise or lower the count.
 *
 * @param {Array<string>} lines - The lines of `requests-<stage>.log`
 * @param {number} ms - Epoch milliseconds of the request about to be sent
 * @returns {number} Lines in the current UTC hour
 * @example
 * countHourLines(['2026-12-16T10:05:00Z test discover http=200 curl_exit=0'], Date.UTC(2026, 11, 16, 10, 59)); // 1
 */
export function countHourLines(lines, ms) {
  const hour = hourOf(ms);
  let count = 0;
  for (const text of lines) {
    const match = LOG_LINE.exec(text);
    if (match !== null && match[1] === hour) {
      count += 1;
    }
  }
  return count;
}

/**
 * Whether the hourly cap stops the next request (Requirement 8.2).
 *
 * @param {Array<string>} lines - The lines of `requests-<stage>.log`
 * @param {number} ms - Epoch milliseconds of the request about to be sent
 * @param {number} cap - `caps.requestsPerStageHour`
 * @returns {boolean} `true` when this hour already holds `cap` lines or more
 * @example
 * capReached(lines, Date.now(), 45);
 */
export function capReached(lines, ms, cap) {
  return countHourLines(lines, ms) >= cap;
}

/**
 * Whether a host is a raw `execute-api` host (Requirement 8.3).
 *
 * @param {string} host - A host with an optional port
 * @returns {boolean} `true` for `<id>.execute-api.<region>.amazonaws.com`
 * @example
 * isExecuteApiHost('abc123.execute-api.us-east-1.amazonaws.com'); // true
 */
export function isExecuteApiHost(host) {
  return typeof host === 'string' && EXECUTE_API_HOST.test(host);
}

/**
 * Resolve the request body file of the Manifest to a real path, or `null` when it cannot be used.
 * It must be a regular file (not a link) whose real path lies under the project's `.kiro/`, and
 * at most 64 KiB (design.md Section 12 step 4).
 *
 * @param {string} projectRoot - The project root
 * @param {string} bodyPath - The Manifest's `requests.<id>.body`, relative to the project
 * @returns {(string|null)} The real path, or `null`
 * @example
 * resolveBodyFile('/work/project', '.kiro/agent-deploy/requests/discover.json');
 */
export function resolveBodyFile(projectRoot, bodyPath) {
  try {
    const absolute = resolve(projectRoot, bodyPath);
    const stat = lstatSync(absolute);
    if (!stat.isFile() || stat.size > MAX_BODY_BYTES) {
      return null;
    }
    const kiroDir = realpathSync(join(projectRoot, '.kiro'));
    const real = realpathSync(absolute);
    const inside = relative(kiroDir, real);
    // >! The body must stay under .kiro/ after links are resolved.
    return inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) ? null : real;
  } catch {
    return null;
  }
}

function recordHostHash(projectRoot, host) {
  const hash = createHash('sha256').update(host).digest('hex');
  if (!readRunRootLines(projectRoot, HOSTS_FILE).includes(hash)) {
    appendRunRootLine(projectRoot, HOSTS_FILE, hash);
  }
}

// Requirement 12.3: keep the time of the first 5xx of the Run. Only with a current Run, and only
// when none is stored yet.
function recordFirst5xx(ctx, ms) {
  if (currentRunId(ctx.projectRoot) === null) {
    return;
  }
  const options = { stages: ctx.manifest.stageNames() };
  const key = `first5xx:${ctx.stageName}`;
  if (getStateValue(ctx.projectRoot, key, options) === null) {
    setStateValue(ctx.projectRoot, key, formatUtc(ms), options);
  }
}

async function originProtectionNote(ctx, host, httpCode) {
  if ((httpCode !== '401' && httpCode !== '403') || !isExecuteApiHost(host)) {
    return false;
  }
  const protection = await ctx.naming.parameter('network', 'ApiOriginProtection');
  return protection.found && protection.value.toLowerCase() === 'true';
}

/**
 * Run `request <request-id>`.
 *
 * @param {Object} ctx - The context ad.mjs builds for a Stage operation
 * @param {Array<string>} args - `[requestId]`, a key of the Manifest's `requests`
 * @returns {Promise<number>} `0` when a response came back (the status is for the caller to
 *   judge), `1` when a check stopped the call or curl got no response
 * @throws {SecretError} When a keyed request's Secret cannot be read (exit codes 1 and 3)
 * @example
 * const code = await run(ctx, ['discover']);
 */
export async function run(ctx, args = []) {
  const [requestId] = args;
  const request = ctx.manifest.requests[requestId];
  const stageName = ctx.stageName;
  // Step 1: endpoint and HTTPS.
  const endpoint = await ctx.naming.endpoint(request.endpoint);
  if (!endpoint.found) {
    endpoint.lines.forEach((text) => line(text));
    stop(`no endpoint for request ${requestId}`);
    return EXIT_STOP;
  }
  // >! Refuse a URL that is not https:// before any request (Requirement 8.1).
  if (!isHttpsUrl(endpoint.url)) {
    stop('endpoint is not an https URL');
    return EXIT_STOP;
  }
  let dataFile = null;
  if (typeof request.body === 'string') {
    if (request.method !== 'POST') {
      stop(`request ${requestId} has a body but its method is not POST`);
      return EXIT_STOP;
    }
    dataFile = resolveBodyFile(ctx.projectRoot, request.body);
    if (dataFile === null) {
      stop(`body file of request ${requestId} is not a regular file under .kiro/`);
      return EXIT_STOP;
    }
  }
  const nowMs = typeof ctx.now === 'function' ? ctx.now() : Date.now();
  // Step 2: the cap. The Stage lock held by ad.mjs makes count and append one step.
  const logName = requestLogName(stageName);
  if (capReached(readRunRootLines(ctx.projectRoot, logName), nowMs, ctx.manifest.caps.requestsPerStageHour)) {
    stop('hourly cap');
    return EXIT_STOP;
  }
  // Step 3.
  recordHostHash(ctx.projectRoot, endpoint.host);
  // Step 4. A keyed request reads its Secret now and passes it to curl on stdin only.
  const spawnOptions = ctx.spawn ? { spawnFn: ctx.spawn } : {};
  const send = (keyValue) => sendRequest({ url: endpoint.url, method: request.method, dataFile, keyValue }, spawnOptions);
  let result;
  try {
    result = typeof request.apiKeyVariable === 'string' && SECRET_NAME.test(request.apiKeyVariable)
      ? await ctx.withSecret(request.apiKeyVariable, send)
      : await send(null);
  } catch (error) {
    if (error instanceof RangeError) {
      // The RangeError text never holds the value.
      stop(`${request.apiKeyVariable} cannot be sent as a header`);
      return EXIT_STOP;
    }
    throw error;
  }
  // Step 5.
  const record = `${formatUtc(nowMs)} ${stageName} ${requestId} http=${result.httpCode} curl_exit=${result.curlExit}`;
  appendRunRootLine(ctx.projectRoot, logName, record);
  // Step 6.
  const note = await originProtectionNote(ctx, endpoint.host, result.httpCode);
  line(note ? `${record} ${ORIGIN_NOTE}` : record);
  if (FIVE_XX.test(result.httpCode)) {
    recordFirst5xx(ctx, nowMs);
  }
  return result.curlExit === 0 ? EXIT_OK : EXIT_STOP;
}
