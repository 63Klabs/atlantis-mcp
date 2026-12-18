// The commit scan of the agent-deploy kit (design.md Section 14, Requirement 11).
//
// Two halves share this file:
//   - The parent half (`local commit`, lib/commit.mjs) turns `git diff --cached -U0` into the added
//     text per file with `parseAddedLines`, and reads a child's answer with `parseScanOutput`.
//   - The child half (`ad.mjs __scan <stage>`) reads the added text from stdin with
//     `readScanInput`, builds one Stage's value list with `collectScanValues`, and compares fixed
//     strings with `findMatches`.
//
// The child prints only `scan ok` or `MATCH <NAME> in <path|message>`. A value never appears in
// an argument, in a printed line, or in a file.
import { createHash, timingSafeEqual } from 'node:crypto';
import { GitCallError } from './git.mjs';

/** Values shorter than this are not scanned (design.md Section 14). */
export const SCAN_MIN_VALUE_LENGTH = 4;
/** The most `MATCH` lines one Stage's scan prints. */
export const SCAN_MAX_MATCH_LINES = 50;
/** The largest stdin payload the child reads, in bytes. */
export const SCAN_MAX_INPUT_BYTES = 32 * 1024 * 1024;

const MAX_PATH_LENGTH = 300;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MATCH_LINE = /^MATCH ([A-Z][A-Z0-9_]{0,80}) in ([\x20-\x7e]{1,300})$/;
const NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,80}$/;

// A path from a `+++` header, as git wrote it: `b/<path>`, quoted with C escapes when the path has
// unusual characters (so it is already printable ASCII), and followed by a TAB when it holds a space.
function pathFromHeader(text) {
  let path = text.replace(/\t.*$/, '');
  if (path === '/dev/null') {
    return null;
  }
  if (path.length >= 2 && path.startsWith('"') && path.endsWith('"')) {
    path = path.slice(1, -1);
  }
  if (path.startsWith('b/')) {
    path = path.slice(2);
  }
  // >! The label is printed, so anything outside printable ASCII becomes `?` and the length is capped.
  return path.replace(/[^\x20-\x7e]/g, '?').slice(0, MAX_PATH_LENGTH);
}

/**
 * Read the added lines of `git diff --cached --no-renames -U0` and group them by file. A hunk is
 * read by its line counts, so an added line whose text starts with `++ ` (it shows as `+++ ...`
 * in the diff) is never taken for a file header.
 *
 * @param {string} diffText - The diff, with `a/` and `b/` prefixes
 * @returns {{files: Array<{path: string, text: string}>, binaryCount: number}} The files that have
 *   added lines, in diff order, with the added lines joined by `\n`, and the number of binary files
 *   (whose content is not scanned)
 * @throws {GitCallError} `git diff output is not valid` when a hunk does not match its counts
 * @example
 * parseAddedLines('+++ b/a.txt\n@@ -0,0 +1 @@\n+hello\n').files; // [{ path: 'a.txt', text: 'hello' }]
 */
export function parseAddedLines(diffText) {
  const files = [];
  let binaryCount = 0;
  let current = null;
  let inHunk = false;
  let oldLeft = 0;
  let newLeft = 0;
  const lines = diffText.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  for (const raw of lines) {
    if (inHunk) {
      if (raw.startsWith('\\')) {
        continue;
      }
      if (oldLeft > 0 && raw.startsWith('-')) {
        oldLeft -= 1;
      } else if (newLeft > 0 && raw.startsWith('+')) {
        newLeft -= 1;
        current?.lines.push(raw.slice(1));
      } else {
        throw new GitCallError('git diff output is not valid');
      }
      inHunk = oldLeft > 0 || newLeft > 0;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const path = pathFromHeader(raw.slice(4));
      current = path === null ? null : { path, lines: [] };
      if (current !== null) {
        files.push(current);
      }
    } else if (raw.startsWith('@@ ')) {
      const match = HUNK_HEADER.exec(raw);
      if (match === null) {
        throw new GitCallError('git diff output is not valid');
      }
      oldLeft = match[2] === undefined ? 1 : Number(match[2]);
      newLeft = match[4] === undefined ? 1 : Number(match[4]);
      inHunk = oldLeft > 0 || newLeft > 0;
    } else if (raw.startsWith('Binary files ') && raw.endsWith(' differ')) {
      binaryCount += 1;
    }
  }
  if (inHunk) {
    throw new GitCallError('git diff output is not valid');
  }
  return {
    files: files.filter((file) => file.lines.length > 0).map((file) => ({ path: file.path, text: file.lines.join('\n') })),
    binaryCount
  };
}

/**
 * Read a child's stdout (Requirement 11.3). Only `MATCH <NAME> in <where>` and `scan ok` lines
 * count. Everything else (the Stage pre-checks print `override:` lines) is ignored.
 *
 * @param {string} stdout - The child's standard output
 * @param {number} code - The child's exit code, or `null` when it did not exit normally
 * @returns {{kind: 'ok'}|{kind: 'match', matches: Array<{name: string, where: string}>}|{kind: 'incomplete'}}
 *   `ok` for exit 0 with `scan ok` and no `MATCH`; `match` for exit 1 with at least one `MATCH`;
 *   `incomplete` for anything else
 * @example
 * parseScanOutput('scan ok\n', 0); // { kind: 'ok' }
 */
export function parseScanOutput(stdout, code) {
  const lines = String(stdout).split('\n');
  const matches = [];
  for (const entry of lines) {
    const match = MATCH_LINE.exec(entry);
    if (match !== null && matches.length < SCAN_MAX_MATCH_LINES) {
      matches.push({ name: match[1], where: match[2] });
    }
  }
  if (code === 0 && matches.length === 0 && lines.includes('scan ok')) {
    return { kind: 'ok' };
  }
  if (code === 1 && matches.length > 0) {
    return { kind: 'match', matches };
  }
  return { kind: 'incomplete' };
}

function digestOf(text) {
  return createHash('sha256').update(String(text)).digest();
}

/**
 * Read and check the payload the commit gate wrote to the child's stdin. The payload is JSON
 * `{ token, files: [{ path, text }], message }`.
 *
 * @param {AsyncIterable<Buffer|string>} stream - Standard input
 * @param {string} token - The token from the child's environment (`AD_INTERNAL`)
 * @param {number} [maxBytes=SCAN_MAX_INPUT_BYTES] - The most bytes to read
 * @returns {Promise<{status: 'ok', value: {files: Array<{path: string, text: string}>, message: string}}
 *   |{status: 'refused'}|{status: 'invalid'}>} `refused` when the token on stdin is not the token in the
 *   environment (the call did not come from the commit gate), `invalid` when the payload is too
 *   large or not the expected shape
 * @example
 * const input = await readScanInput(process.stdin, process.env.AD_INTERNAL);
 */
export async function readScanInput(stream, token, maxBytes = SCAN_MAX_INPUT_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > maxBytes) {
      return { status: 'invalid' };
    }
    chunks.push(buffer);
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    // >! No parse message: it can quote part of the payload.
    return { status: 'refused' };
  }
  // >! Compare digests with timingSafeEqual so the token is not learned by timing.
  if (typeof token !== 'string' || token === '' || payload === null || typeof payload !== 'object'
    || typeof payload.token !== 'string' || !timingSafeEqual(digestOf(payload.token), digestOf(token))) {
    return { status: 'refused' };
  }
  const { files, message } = payload;
  const shapeOk = Array.isArray(files) && typeof message === 'string'
    && files.every((file) => file !== null && typeof file === 'object'
      && typeof file.path === 'string' && typeof file.text === 'string');
  return shapeOk ? { status: 'ok', value: { files, message } } : { status: 'invalid' };
}

/**
 * The local part of an address: the text before the last `@`, or the whole value when it has none.
 *
 * @param {string} value - A PII value
 * @returns {string} The local part
 * @example
 * localPart('agent.test@example.com'); // 'agent.test'
 */
export function localPart(value) {
  const at = value.lastIndexOf('@');
  return at === -1 ? value : value.slice(0, at);
}

/**
 * Build one Stage's value list (Requirement 11.2): `ACCOUNT_ID`, the stage prefix, each Lookup
 * value, each Secret, and for each `pii` Secret the whole value and its local part.
 * `PREFIX`, `PROJECT_ID`, `STAGE_ID`, `REGION`, and `PROFILE` are not scanned on their own. The
 * values stay in memory: Secrets are read through `withSecret` and are not cached.
 *
 * @param {Object} ctx - The context ad.mjs built for the Stage (`stage`, `naming`, `withSecret`)
 * @returns {Promise<Array<{name: string, value: string, pii: boolean}>>} The values with their
 *   variable names. A Lookup whose output is absent adds nothing
 * @throws {SecretError} When a Secret cannot be read
 * @throws {AwsCallError} When a Lookup's stack cannot be described
 * @example
 * const values = await collectScanValues(ctx);
 */
export async function collectScanValues(ctx) {
  const { identifiers, references } = ctx.stage;
  const values = [
    { name: 'ACCOUNT_ID', value: identifiers.get('ACCOUNT_ID'), pii: false },
    {
      name: 'STAGE_PREFIX',
      value: `${identifiers.get('PREFIX')}-${identifiers.get('PROJECT_ID')}-${identifiers.get('STAGE_ID')}`,
      pii: false
    }
  ];
  for (const lookupName of ctx.naming.lookupNames()) {
    const result = await ctx.naming.lookup(lookupName);
    if (result.found) {
      // `${CLOUDFRONT_DOMAIN}` is the Expression; the name is the text inside the braces.
      values.push({ name: ctx.naming.lookupExpression(lookupName).slice(2, -1), value: result.value, pii: false });
    }
  }
  for (const [name, reference] of references) {
    await ctx.withSecret(name, (value) => {
      values.push({ name, value, pii: reference.class === 'pii' });
      if (reference.class === 'pii') {
        values.push({ name: `${name}_LOCAL`, value: localPart(value), pii: true });
      }
    });
  }
  return values;
}

/**
 * Compare fixed strings (Requirement 11.2, 11.3.1). The diff and the message are data: they are
 * searched with `includes` and never evaluated.
 *
 * @param {Array<{name: string, value: string}>} values - The value list
 * @param {{files: Array<{path: string, text: string}>, message: string}} input - The added text and the message
 * @returns {Array<{name: string, where: string}>} One entry per value and place, at most 50: `where` is a
 *   path or `message`. A value shorter than 4 characters is skipped
 * @example
 * findMatches([{ name: 'TOKEN', value: 'abcd1234' }], { files: [{ path: 'a.txt', text: 'x abcd1234' }], message: '' });
 * // [{ name: 'TOKEN', where: 'a.txt' }]
 */
export function findMatches(values, { files, message }) {
  const found = [];
  const seen = new Set();
  for (const { name, value } of values) {
    if (!NAME_PATTERN.test(name) || typeof value !== 'string' || value.length < SCAN_MIN_VALUE_LENGTH) {
      continue;
    }
    const places = files.filter((file) => file.text.includes(value)).map((file) => file.path);
    if (message.includes(value)) {
      places.push('message');
    }
    for (const where of places) {
      const key = `${name}\0${where}`;
      if (!seen.has(key) && found.length < SCAN_MAX_MATCH_LINES) {
        seen.add(key);
        found.push({ name, where });
      }
    }
  }
  return found;
}
