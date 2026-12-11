/** @jest-environment node */

/**
 * Guard test: every external script and stylesheet on the static site is pinned.
 *
 * Validates: 0-0-8-pin-auth-page-cdn-script Requirements 5.1 to 5.10
 *
 * Scans every .html file under public/ as raw text (no network, no child process)
 * and requires each external <script src> and <link rel="stylesheet|preload|modulepreload">
 * to use an allowlisted host, an exact version, an integrity hash, and
 * crossorigin="anonymous". See docs/developer/static-site-cdn-scripts.md.
 *
 * Rules:
 *   R1 scheme is https://
 *   R2 host is in ALLOWED_HOSTS
 *   R3 path names an exact MAJOR.MINOR.PATCH version, with no query or fragment
 *   R4 integrity is a single sha384 or sha512 value
 *   R5 crossorigin is exactly "anonymous"
 *   R6 tags for the same package are identical across every page
 *   R7 each Auth page loads the Cognito SDK exactly once; no other page loads it
 *   R8 the Cognito SDK major version is 6
 *
 * Adding a host to ALLOWED_HOSTS is a deliberate, reviewed change: make it in the
 * same commit as the page that needs it and say why in the commit message.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { join, resolve, sep } from 'path';

const PUBLIC_DIR = resolve(import.meta.dirname, '../public');
const DOC_PATH = 'docs/developer/static-site-cdn-scripts.md';
const ALLOWED_HOSTS = ['cdn.jsdelivr.net'];
const LINK_RELS = ['stylesheet', 'preload', 'modulepreload'];
const SDK_PACKAGE = 'amazon-cognito-identity-js';
const SDK_MAJOR = '6';
const AUTH_PAGES = [
  'login/index.html',
  'register/index.html',
  'forgot-password/index.html',
  'profile/index.html'
];

// >! Linear-time patterns only (no nested quantifiers) to avoid ReDoS on page text.
const TAG_PATTERN = /<(script|link)\b[^>]*>/gi;
const ATTRIBUTE_PATTERN = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const JSDELIVR_NPM_PATH = /^\/npm\/((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d+)\.(\d+)\.(\d+)\/[^?#]+$/;
const INTEGRITY_PATTERN = /^(?:sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/;
const EXTERNAL_URL = /^(?:https?:)?\/\//i;
const NPM_PACKAGE_NAME = /^\/npm\/((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@|\/|$)/;
const SDK_URL_PATTERN = /\/npm\/amazon-cognito-identity-js(?:@|\/|$)/;

// Base used only to parse protocol-relative URLs, so R2 and R3 can still be checked.
const PARSE_BASE = 'https://protocol-relative.invalid';

const RULE_TEXT = {
  scheme: 'must use https://',
  host: 'host is not in the allowlist',
  exactVersion: 'must name an exact MAJOR.MINOR.PATCH version',
  integrity: 'needs a single sha384 or sha512 integrity value',
  crossorigin: 'needs crossorigin="anonymous"',
  identical: 'differs from the tag in',
  sdkOnce: 'must load the Cognito SDK exactly once',
  sdkNotHere: 'must not load the Cognito SDK',
  sdkMajor: 'The auth pages use the amazon-cognito-identity-js version 6 API (CognitoUserPool, CognitoUser). A different major version is a migration, not a bump.'
};

/**
 * Parse the attributes of one opening tag.
 *
 * @param {string} tagText - Full opening tag, for example `<script src="x" defer>`.
 * @returns {Object.<string, string>} Attribute values keyed by lower-cased name.
 *   A bare attribute (no `=`) has the value `''`.
 */
function parseAttributes(tagText) {
  // >! Strip the tag name and the closing bracket so they are not read as attributes.
  const inner = tagText.replace(/^<[a-z]+/i, '').replace(/\/?>$/, '');
  const attributes = {};
  for (const match of inner.matchAll(ATTRIBUTE_PATTERN)) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (!(name in attributes)) {
      attributes[name] = value;
    }
  }
  return attributes;
}

/**
 * Find the external `<script src>` and `<link rel="stylesheet|preload|modulepreload">`
 * tags in an HTML string.
 *
 * A URL is external when it starts with `http:`, `https:`, or `//`. Relative and
 * root-relative URLs, inline scripts, and `<a href>` links are ignored.
 *
 * @param {string} html - Raw HTML text.
 * @param {string} file - Path of the file, relative to `public/`, used in failure messages.
 * @returns {Array.<{file: string, tag: string, url: string, attributes: Object.<string, string>}>}
 *   One entry per external tag, in document order.
 */
function findExternalTags(html, file) {
  const entries = [];
  for (const match of html.matchAll(TAG_PATTERN)) {
    const tag = match[0];
    const tagName = match[1].toLowerCase();
    const attributes = parseAttributes(tag);
    let url;
    if (tagName === 'script') {
      url = attributes.src;
    } else {
      const rels = (attributes.rel ?? '').toLowerCase().split(/\s+/);
      if (rels.some((rel) => LINK_RELS.includes(rel))) {
        url = attributes.href;
      }
    }
    if (url !== undefined && EXTERNAL_URL.test(url)) {
      entries.push({ file, tag, url, attributes });
    }
  }
  return entries;
}

/**
 * Parse a URL, resolving a protocol-relative URL against a placeholder base.
 *
 * @param {string} url - URL from a `src` or `href` attribute.
 * @returns {URL|null} The parsed URL, or null when it cannot be parsed.
 */
function parseUrl(url) {
  try {
    return new URL(url, PARSE_BASE);
  } catch {
    return null;
  }
}

/**
 * Read the package name and exact version from a jsDelivr npm URL.
 *
 * @param {string} url - URL from a `src` or `href` attribute.
 * @returns {{name: string, major: string, version: string}|null} The package, or
 *   null unless the URL passes R1 (https), R2 (allowlisted host), and R3 (exact version).
 */
function packageOf(url) {
  if (!url.startsWith('https://') || /[?#]/.test(url)) {
    return null;
  }
  const parsed = parseUrl(url);
  if (parsed === null || !ALLOWED_HOSTS.includes(parsed.host)) {
    return null;
  }
  const match = parsed.pathname.match(JSDELIVR_NPM_PATH);
  if (match === null) {
    return null;
  }
  return { name: match[1], major: match[2], version: `${match[2]}.${match[3]}.${match[4]}` };
}

/**
 * Read only the package name from a jsDelivr npm URL, whatever its version form.
 * R6 uses this so that a tag left on a range (for example `@6`) is still compared
 * with the pinned tags for the same package.
 *
 * @param {string} url - URL from a `src` or `href` attribute.
 * @returns {string|null} The package name, or null when the path is not `/npm/<package>...`.
 */
function packageNameOf(url) {
  const parsed = parseUrl(url);
  if (parsed === null) {
    return null;
  }
  const match = parsed.pathname.match(NPM_PACKAGE_NAME);
  return match === null ? null : match[1];
}

/**
 * Format one failure line.
 *
 * @param {string} file - Path of the file, relative to `public/`.
 * @param {string} tag - The offending tag text.
 * @param {string} ruleText - The rule that was broken.
 * @returns {string} A failure line naming the file, the rule, the tag, and the developer page.
 */
function formatFailure(file, tag, ruleText) {
  return `${file}: ${ruleText}\n  tag: ${tag}\n  see ${DOC_PATH}`;
}

/**
 * Check one external tag against rules R1 to R5.
 *
 * @param {{file: string, tag: string, url: string, attributes: Object.<string, string>}} entry -
 *   An entry returned by `findExternalTags`.
 * @returns {Array.<string>} Failure lines; empty when the tag passes.
 */
function checkTag(entry) {
  const { file, tag, url, attributes } = entry;
  const failures = [];
  const parsed = parseUrl(url);

  // R1: https only (rejects http: and protocol-relative //).
  if (!url.startsWith('https://')) {
    failures.push(formatFailure(file, tag, RULE_TEXT.scheme));
  }
  // R2: allowlisted host.
  if (parsed === null || !ALLOWED_HOSTS.includes(parsed.host)) {
    failures.push(formatFailure(file, tag, RULE_TEXT.host));
  }
  // R3: exact MAJOR.MINOR.PATCH, no query or fragment.
  if (parsed === null || /[?#]/.test(url) || !JSDELIVR_NPM_PATH.test(parsed.pathname)) {
    failures.push(formatFailure(file, tag, RULE_TEXT.exactVersion));
  }
  // R4: a single sha384 or sha512 integrity value.
  if (attributes.integrity === undefined || !INTEGRITY_PATTERN.test(attributes.integrity)) {
    failures.push(formatFailure(file, tag, RULE_TEXT.integrity));
  }
  // R5: crossorigin="anonymous", so the browser can check integrity on a CORS response.
  if (attributes.crossorigin !== 'anonymous') {
    failures.push(formatFailure(file, tag, RULE_TEXT.crossorigin));
  }
  return failures;
}

/**
 * List every `.html` file under a directory, recursively.
 *
 * @param {string} dir - Absolute directory path.
 * @returns {Array.<string>} Paths relative to `dir`, with `/` separators, sorted.
 */
function listHtmlFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map((entry) => String(entry).split(sep).join('/'))
    .filter((entry) => entry.endsWith('.html'))
    .sort();
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PINNED = 'https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js';
const HASH = 'sha384-SVW/JUAWuaFjpcvT65qqpCfy5aD/6+mTPt046MJYXaNbaI70H1WE4fvhVc0iKOvi';
const SDK_BASE = 'https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js';
const SDK_FILE = '/dist/amazon-cognito-identity.min.js';

/**
 * Build a script tag from the fixture template.
 *
 * @param {Object} [options={}] - Values to place in the template.
 * @param {string} [options.url=PINNED] - The `src` value.
 * @param {string|null} [options.integrity=HASH] - The `integrity` value, or null to omit it.
 * @param {string|null} [options.crossorigin='anonymous'] - The `crossorigin` value, or null to omit it.
 * @returns {string} The script tag.
 */
function scriptFixture({ url = PINNED, integrity = HASH, crossorigin = 'anonymous' } = {}) {
  const integrityPart = integrity === null ? '' : ` integrity="${integrity}"`;
  const crossoriginPart = crossorigin === null ? '' : ` crossorigin="${crossorigin}"`;
  return `<script src="${url}"${integrityPart}${crossoriginPart}></script>`;
}

const REJECTED = [
  { label: 'range @6', html: scriptFixture({ url: `${SDK_BASE}@6${SDK_FILE}` }), rules: [RULE_TEXT.exactVersion] },
  { label: '@latest', html: scriptFixture({ url: `${SDK_BASE}@latest${SDK_FILE}` }), rules: [RULE_TEXT.exactVersion] },
  { label: 'bare package path', html: scriptFixture({ url: SDK_BASE }), rules: [RULE_TEXT.exactVersion] },
  { label: 'range @6.3', html: scriptFixture({ url: `${SDK_BASE}@6.3${SDK_FILE}` }), rules: [RULE_TEXT.exactVersion] },
  { label: 'range @^6.3.22', html: scriptFixture({ url: `${SDK_BASE}@^6.3.22${SDK_FILE}` }), rules: [RULE_TEXT.exactVersion] },
  { label: 'integrity missing', html: scriptFixture({ integrity: null }), rules: [RULE_TEXT.integrity] },
  { label: 'sha256 integrity', html: scriptFixture({ integrity: `sha256-${'A'.repeat(43)}=` }), rules: [RULE_TEXT.integrity] },
  { label: 'crossorigin missing', html: scriptFixture({ crossorigin: null }), rules: [RULE_TEXT.crossorigin] },
  { label: 'crossorigin use-credentials', html: scriptFixture({ crossorigin: 'use-credentials' }), rules: [RULE_TEXT.crossorigin] },
  {
    label: 'host unpkg.com',
    html: scriptFixture({ url: 'https://unpkg.com/amazon-cognito-identity-js@6.3.22/dist/amazon-cognito-identity.min.js' }),
    rules: [RULE_TEXT.host]
  },
  {
    label: 'http: scheme',
    html: scriptFixture({ url: PINNED.replace('https://', 'http://') }),
    rules: [RULE_TEXT.scheme]
  },
  {
    label: 'protocol-relative //',
    html: scriptFixture({ url: PINNED.replace('https://', '//') }),
    rules: [RULE_TEXT.scheme]
  },
  {
    label: 'stylesheet with a range and no integrity or crossorigin',
    html: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pkg@1/x.css">',
    rules: [RULE_TEXT.exactVersion, RULE_TEXT.integrity, RULE_TEXT.crossorigin]
  }
];

const IGNORED = [
  { label: 'relative script src', html: '<script src="/js/password-validator.js?v=0-0-6"></script>' },
  { label: 'anchor link', html: '<a href="https://github.com/63Klabs">63Klabs</a>' },
  { label: 'relative stylesheet', html: '<link rel="stylesheet" href="/css/index.css">' }
];

describe('external script checker (fixtures)', () => {
  it.each(REJECTED)('rejects: $label', ({ html, rules }) => {
    const entries = findExternalTags(html, 'fixture.html');
    expect(entries).toHaveLength(1);
    const failures = checkTag(entries[0]);
    expect(failures.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(failures.some((line) => line.includes(rule))).toBe(true);
    }
    for (const line of failures) {
      expect(line).toContain('fixture.html: ');
      expect(line).toContain(`tag: ${entries[0].tag}`);
      expect(line).toContain(DOC_PATH);
    }
  });

  it('accepts the pinned SDK tag', () => {
    const html = scriptFixture();
    const entries = findExternalTags(html, 'fixture.html');
    expect(entries).toHaveLength(1);
    expect(checkTag(entries[0])).toEqual([]);
    expect(packageOf(entries[0].url)).toEqual({ name: SDK_PACKAGE, major: '6', version: '6.3.22' });
  });

  it('reads a scoped package name', () => {
    expect(packageOf('https://cdn.jsdelivr.net/npm/@scope/pkg@1.2.3/dist/x.js'))
      .toEqual({ name: '@scope/pkg', major: '1', version: '1.2.3' });
  });

  it('reads the package name of a range tag for the identical-tag rule (R6)', () => {
    expect(packageOf(`${SDK_BASE}@6${SDK_FILE}`)).toBeNull();
    expect(packageNameOf(`${SDK_BASE}@6${SDK_FILE}`)).toBe(SDK_PACKAGE);
    expect(packageNameOf(PINNED)).toBe(SDK_PACKAGE);
    expect(packageNameOf('https://cdn.jsdelivr.net/gh/user/repo@1.0.0/x.js')).toBeNull();
  });

  it.each(IGNORED)('ignores: $label', ({ html }) => {
    expect(findExternalTags(html, 'fixture.html')).toEqual([]);
  });
});

describe('static pages under public/', () => {
  const files = listHtmlFiles(PUBLIC_DIR);
  const entries = files.flatMap((file) => findExternalTags(readFileSync(join(PUBLIC_DIR, file), 'utf8'), file));

  it('finds at least one HTML file and at least four external tags', () => {
    expect(files.length).toBeGreaterThanOrEqual(1);
    expect(entries.length).toBeGreaterThanOrEqual(4);
  });

  it('every external tag uses https, an allowlisted host, an exact version, integrity, and crossorigin (R1 to R5)', () => {
    const failures = entries.flatMap((entry) => checkTag(entry));
    expect(failures).toEqual([]);
  });

  it('tags for the same package are identical across pages (R6)', () => {
    const failures = [];
    const firstByPackage = new Map();
    for (const entry of entries) {
      const name = packageNameOf(entry.url);
      if (name === null) {
        continue;
      }
      const first = firstByPackage.get(name);
      if (first === undefined) {
        firstByPackage.set(name, entry);
      } else if (first.tag !== entry.tag) {
        failures.push(formatFailure(entry.file, entry.tag, `${RULE_TEXT.identical} ${first.file}`));
      }
    }
    expect(failures).toEqual([]);
  });

  it('each auth page loads the Cognito SDK exactly once, at major version 6, and no other page loads it (R7, R8)', () => {
    const failures = [];
    for (const file of files) {
      const sdkEntries = entries.filter((entry) => entry.file === file && SDK_URL_PATTERN.test(entry.url));
      if (AUTH_PAGES.includes(file)) {
        if (sdkEntries.length !== 1) {
          failures.push(formatFailure(file, sdkEntries.map((entry) => entry.tag).join(' ') || '(none)', RULE_TEXT.sdkOnce));
        }
      } else {
        for (const entry of sdkEntries) {
          failures.push(formatFailure(file, entry.tag, RULE_TEXT.sdkNotHere));
        }
      }
      for (const entry of sdkEntries) {
        const pkg = packageOf(entry.url);
        if (pkg === null || pkg.name !== SDK_PACKAGE || pkg.major !== SDK_MAJOR) {
          failures.push(formatFailure(file, entry.tag, RULE_TEXT.sdkMajor));
        }
      }
    }
    for (const page of AUTH_PAGES) {
      if (!files.includes(page)) {
        failures.push(formatFailure(page, '(file not found)', RULE_TEXT.sdkOnce));
      }
    }
    expect(failures).toEqual([]);
  });
});
