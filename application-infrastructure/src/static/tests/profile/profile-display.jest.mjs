/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from '../helpers/load-page.mjs';

/**
 * Tests for the key, tier, and member-since display on the real profile page.
 *
 * The suite loads `public/profile/index.html` with `loadPage` and runs its scripts with
 * `executePageScripts`, so a change to the page changes what is tested. No network: `fetch`
 * is a stub, and the clock is fixed with fake timers.
 *
 * Validates: Requirements 10.1 to 10.7, 11.1 to 11.5, 12.1 to 12.4, 18.4
 *
 * **CP15** (table-driven): for each tier in registered, paid, private, with and without an end
 * date, from the profile response and from the JWT fallback, `#upgrade-section` is visible
 * exactly for `registered`.
 */

const HTML_PATH = resolve(import.meta.dirname, '../../public/profile/index.html');
const CSS_PATH = resolve(import.meta.dirname, '../../public/css/index.css');

/** Fixed "now" for every test: 2026-06-15T12:00:00Z. */
const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0);
const DAY_MS = 86400000;

/**
 * ISO 8601 string for a time offset from the fixed "now".
 *
 * @param {number} offsetMs - Offset from now in milliseconds
 * @returns {string} ISO 8601 string
 */
function isoFromNow(offsetMs) {
  return new Date(NOW_MS + offsetMs).toISOString();
}

/**
 * Date text the page shows for an ISO string.
 *
 * @param {string} iso - ISO 8601 string
 * @returns {string} Locale date text
 */
function dateText(iso) {
  return new Date(iso).toLocaleDateString();
}

/**
 * Build an unsigned JWT-shaped string whose payload carries the given claims.
 *
 * @param {Object} claims - Payload claims
 * @returns {string} Token string `header.payload.signature`
 */
function buildJwt(claims) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `e30.${payload}.sig`;
}

/**
 * Let pending promise callbacks run. The page chains several promises per request.
 *
 * @returns {Promise<void>}
 */
async function flush() {
  for (let i = 0; i < 40; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Build a fetch response stub.
 *
 * @param {number} status - HTTP status
 * @param {Object} body - JSON body
 * @returns {{ok: boolean, status: number, json: Function}} Response stub
 */
function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: jest.fn().mockResolvedValue(body) };
}

/**
 * Install the SDK mock with a signed-in user, stub `fetch` with a router by path, load the
 * profile page, run its scripts, and wait for the first render.
 *
 * @param {Object} options - Test inputs
 * @param {Object|null} [options.profile] - Body for GET /auth/profile with status 200
 * @param {number} [options.profileStatus=200] - Status for GET /auth/profile when `profile` is given
 * @param {boolean} [options.networkError=false] - Make the profile request reject
 * @param {Object} [options.claims] - Claims inside the ID token
 * @param {Object} [options.regenerate] - Body for POST /auth/key/regenerate with status 200
 * @param {Object} [options.voucher] - Body for POST /auth/voucher/redeem with status 200
 * @returns {Promise<{fetchMock: jest.Mock}>} The fetch stub
 */
async function mountProfile({
  profile = null,
  profileStatus = 200,
  networkError = false,
  claims = { email: 'jwt-user@example.com', 'custom:tier': 'registered' },
  regenerate = null,
  voucher = null
} = {}) {
  const session = {
    isValid: jest.fn().mockReturnValue(true),
    getIdToken: jest.fn().mockReturnValue({ getJwtToken: jest.fn().mockReturnValue(buildJwt(claims)) })
  };
  const cognitoUser = {
    getSession: jest.fn().mockImplementation((callback) => callback(null, session)),
    signOut: jest.fn()
  };
  const cognitoMock = setupCognitoMock();
  cognitoMock.CognitoUserPool.mockImplementation(() => ({
    signUp: jest.fn(),
    getCurrentUser: jest.fn().mockReturnValue(cognitoUser)
  }));

  const fetchMock = jest.fn().mockImplementation((url, init) => {
    const method = (init && init.method) || 'GET';
    if (url.endsWith('/auth/profile') && method === 'GET') {
      if (networkError) {
        return Promise.reject(new Error('network down'));
      }
      return Promise.resolve(jsonResponse(profileStatus, profile || {}));
    }
    if (url.endsWith('/auth/key/regenerate')) {
      return Promise.resolve(jsonResponse(200, regenerate || {}));
    }
    if (url.endsWith('/auth/voucher/redeem')) {
      return Promise.resolve(jsonResponse(200, voucher || {}));
    }
    return Promise.reject(new Error(`unexpected request ${method} ${url}`));
  });
  window.fetch = fetchMock;

  const html = loadPage(HTML_PATH);
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, HTML_PATH);
  await flush();
  return { fetchMock };
}

/**
 * A profile response body with the key and tier fields; callers override what they test.
 *
 * @param {Object} [overrides] - Fields to replace
 * @returns {Object} Profile response body
 */
function profileBody(overrides = {}) {
  return {
    email: 'person@example.com',
    memberSince: isoFromNow(-400 * DAY_MS),
    tier: 'registered',
    tierExpiresAt: null,
    nextTier: null,
    nextTierExpiresAt: null,
    createdAt: isoFromNow(-20 * DAY_MS),
    keyExpiresAt: isoFromNow(100 * DAY_MS),
    keyState: 'active',
    rateLimits: { limit: 100, windowMinutes: 60, remaining: 50, windowResetAt: Math.floor(NOW_MS / 1000) + 3600 },
    ...overrides
  };
}

/**
 * Shorthand for an element by id.
 *
 * @param {string} id - Element id
 * @returns {HTMLElement} The element
 */
function el(id) {
  return document.getElementById(id);
}

/**
 * Whether the element is hidden by the `hidden` class.
 *
 * @param {string} id - Element id
 * @returns {boolean} True when the class is present
 */
function isHidden(id) {
  return el(id).classList.contains('hidden');
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW_MS });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  document.body.innerHTML = '';
  delete window.AmazonCognitoIdentity;
  delete window.PasswordValidator;
  delete window.fetch;
});

describe('Profile page: key dates (Requirement 10)', () => {
  it('shows the issue and expiry dates and no notice for an active key far from expiry', async () => {
    const body = profileBody();
    await mountProfile({ profile: body });

    expect(isHidden('key-issued-label')).toBe(false);
    expect(isHidden('key-issued')).toBe(false);
    expect(el('key-issued').textContent).toBe(dateText(body.createdAt));
    expect(isHidden('key-expires-label')).toBe(false);
    expect(isHidden('key-expires')).toBe(false);
    expect(el('key-expires').textContent).toBe(dateText(body.keyExpiresAt));
    expect(el('key-expiry-notice').textContent).toBe('');
    expect(el('key-expiry-notice').classList.contains('visible')).toBe(false);
    expect(isHidden('key-expiry-notice')).toBe(true);
  });

  it('shows the soon notice with the date when the key expires in exactly 14 days', async () => {
    const body = profileBody({ keyExpiresAt: isoFromNow(14 * DAY_MS) });
    await mountProfile({ profile: body });

    const notice = el('key-expiry-notice');
    expect(notice.classList.contains('visible')).toBe(true);
    expect(notice.classList.contains('hidden')).toBe(false);
    expect(notice.textContent).toContain('Your API key expires on ' + dateText(body.keyExpiresAt));
    expect(notice.textContent).toContain('Regenerate API Key');
  });

  it('shows no notice when the key expires in 15 days', async () => {
    await mountProfile({ profile: profileBody({ keyExpiresAt: isoFromNow(15 * DAY_MS) }) });

    expect(el('key-expiry-notice').textContent).toBe('');
    expect(el('key-expiry-notice').classList.contains('visible')).toBe(false);
    expect(isHidden('key-expiry-notice')).toBe(true);
  });

  it('shows the expired notice with the date for an expired key', async () => {
    const body = profileBody({ keyExpiresAt: isoFromNow(-3 * DAY_MS), keyState: 'expired' });
    await mountProfile({ profile: body });

    const notice = el('key-expiry-notice');
    expect(notice.classList.contains('visible')).toBe(true);
    expect(notice.classList.contains('hidden')).toBe(false);
    expect(notice.textContent).toContain('Your API key expired on ' + dateText(body.keyExpiresAt));
    expect(el('key-expires').textContent).toBe(dateText(body.keyExpiresAt));
  });

  it('shows the dateless expired notice and hides the expiry row for an expired key without a date', async () => {
    await mountProfile({ profile: profileBody({ keyExpiresAt: null, keyState: 'expired' }) });

    const notice = el('key-expiry-notice');
    expect(notice.classList.contains('visible')).toBe(true);
    expect(notice.classList.contains('hidden')).toBe(false);
    expect(notice.textContent).toContain('Your API key has expired.');
    expect(notice.textContent).not.toContain('Invalid Date');
    expect(isHidden('key-expires')).toBe(true);
    expect(isHidden('key-expires-label')).toBe(true);
  });

  it('shows the dateless expired notice for a malformed key and hides the expiry row', async () => {
    await mountProfile({
      profile: profileBody({ keyExpiresAt: 'not-a-date', keyState: 'malformed' })
    });

    const notice = el('key-expiry-notice');
    expect(notice.classList.contains('visible')).toBe(true);
    expect(notice.classList.contains('hidden')).toBe(false);
    expect(notice.textContent).toContain('Your API key has expired.');
    expect(isHidden('key-expires')).toBe(true);
    expect(isHidden('key-expires-label')).toBe(true);
    expect(document.body.textContent).not.toContain('Invalid Date');
  });

  it('shows member since from the profile response', async () => {
    const body = profileBody();
    await mountProfile({ profile: body });

    expect(isHidden('created-label')).toBe(false);
    expect(isHidden('account-created')).toBe(false);
    expect(el('account-created').textContent).toBe(dateText(body.memberSince));
  });

  it('hides member since when the response has no usable date', async () => {
    await mountProfile({ profile: profileBody({ memberSince: null }) });

    expect(isHidden('created-label')).toBe(true);
    expect(isHidden('account-created')).toBe(true);
  });
});

describe('Profile page: JWT fallback (Requirement 10.6)', () => {
  it('hides the key rows, member since, and the notice when the profile request returns an error', async () => {
    await mountProfile({ profile: { error: 'boom' }, profileStatus: 500 });

    expect(el('profile-error').classList.contains('visible')).toBe(true);
    expect(el('user-email').textContent).toBe('jwt-user@example.com');
    for (const id of ['key-issued-label', 'key-issued', 'key-expires-label', 'key-expires', 'created-label', 'account-created']) {
      expect(isHidden(id)).toBe(true);
    }
    expect(el('key-expiry-notice').textContent).toBe('');
    expect(el('key-expiry-notice').classList.contains('visible')).toBe(false);
    expect(isHidden('key-expiry-notice')).toBe(true);
  });

  it('hides the key rows and member since when the profile request fails on the network', async () => {
    await mountProfile({ networkError: true });

    expect(el('profile-error').classList.contains('visible')).toBe(true);
    for (const id of ['key-issued', 'key-expires', 'account-created', 'tier-expiry', 'next-tier']) {
      expect(isHidden(id)).toBe(true);
    }
  });
});

describe('Profile page: tier dates (Requirement 11)', () => {
  it('shows the end date and a "Then:" line with its own end date', async () => {
    const body = profileBody({
      tier: 'paid',
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      nextTier: 'registered',
      nextTierExpiresAt: isoFromNow(90 * DAY_MS)
    });
    await mountProfile({ profile: body });

    expect(el('current-tier').textContent).toBe('Paid');
    expect(isHidden('expiry-label')).toBe(false);
    expect(el('tier-expiry').textContent).toBe(dateText(body.tierExpiresAt));
    expect(isHidden('next-tier-label')).toBe(false);
    expect(el('next-tier-label').textContent).toBe('Then:');
    expect(el('next-tier').textContent).toBe('Registered until ' + dateText(body.nextTierExpiresAt));
  });

  it('shows a "Then:" line without a date when the next tier has no end date', async () => {
    await mountProfile({
      profile: profileBody({
        tier: 'private',
        tierExpiresAt: isoFromNow(30 * DAY_MS),
        nextTier: 'paid',
        nextTierExpiresAt: null
      })
    });

    expect(el('next-tier').textContent).toBe('Paid');
    expect(isHidden('next-tier')).toBe(false);
  });

  it('names the registered tier after an end date when the response has no next tier', async () => {
    await mountProfile({
      profile: profileBody({ tier: 'paid', tierExpiresAt: isoFromNow(30 * DAY_MS), nextTier: null })
    });

    expect(el('next-tier').textContent).toBe('Registered');
  });

  it('hides the end date and the "Then:" line when the tier has no end date', async () => {
    await mountProfile({ profile: profileBody({ tier: 'paid', tierExpiresAt: null, nextTier: 'registered' }) });

    expect(isHidden('expiry-label')).toBe(true);
    expect(isHidden('tier-expiry')).toBe(true);
    expect(isHidden('next-tier-label')).toBe(true);
    expect(isHidden('next-tier')).toBe(true);
  });

  it('hides the end date and the "Then:" line for a malformed tierExpiresAt string', async () => {
    await mountProfile({
      profile: profileBody({ tier: 'paid', tierExpiresAt: 'sometime next week', nextTier: 'registered' })
    });

    expect(isHidden('tier-expiry')).toBe(true);
    expect(isHidden('next-tier')).toBe(true);
    expect(document.body.textContent).not.toContain('Invalid Date');
  });

  it('ignores a malformed nextTierExpiresAt and still shows the "Then:" tier', async () => {
    await mountProfile({
      profile: profileBody({
        tier: 'paid',
        tierExpiresAt: isoFromNow(30 * DAY_MS),
        nextTier: 'registered',
        nextTierExpiresAt: '2027-99-99'
      })
    });

    expect(el('next-tier').textContent).toBe('Registered');
    expect(document.body.textContent).not.toContain('Invalid Date');
  });
});

describe('Profile page: voucher redraw (Requirement 11.5)', () => {
  /**
   * Type a code into the voucher form and submit it.
   *
   * @returns {Promise<void>}
   */
  async function redeemCode() {
    el('voucher-code').value = 'EXAMPLE2026';
    el('voucher-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
  }

  it('replaces the tier rows with the voucher response', async () => {
    const first = profileBody({
      tier: 'paid',
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      nextTier: 'registered',
      nextTierExpiresAt: null
    });
    const voucher = {
      tier: 'private',
      tierExpiresAt: isoFromNow(60 * DAY_MS),
      nextTier: 'paid',
      nextTierExpiresAt: isoFromNow(120 * DAY_MS)
    };
    await mountProfile({ profile: first, voucher });
    expect(el('next-tier').textContent).toBe('Registered');

    await redeemCode();

    expect(el('current-tier').textContent).toBe('Private');
    expect(el('tier-expiry').textContent).toBe(dateText(voucher.tierExpiresAt));
    expect(el('next-tier').textContent).toBe('Paid until ' + dateText(voucher.nextTierExpiresAt));
    expect(el('voucher-success').textContent).toContain('Upgraded to private tier until ' + dateText(voucher.tierExpiresAt));
  });

  it('hides the end date and "Then:" rows when the voucher response has no end date', async () => {
    const first = profileBody({
      tier: 'paid',
      tierExpiresAt: isoFromNow(30 * DAY_MS),
      nextTier: 'registered'
    });
    await mountProfile({ profile: first, voucher: { tier: 'private', tierExpiresAt: null } });
    expect(isHidden('tier-expiry')).toBe(false);

    await redeemCode();

    expect(el('current-tier').textContent).toBe('Private');
    expect(isHidden('expiry-label')).toBe(true);
    expect(isHidden('tier-expiry')).toBe(true);
    expect(isHidden('next-tier-label')).toBe(true);
    expect(isHidden('next-tier')).toBe(true);
  });

  it('shows the upgrade section after a voucher response whose tier is registered', async () => {
    await mountProfile({ profile: profileBody({ tier: 'paid' }), voucher: { tier: 'registered', tierExpiresAt: null } });
    expect(isHidden('upgrade-section')).toBe(true);

    await redeemCode();

    expect(isHidden('upgrade-section')).toBe(false);
  });
});

describe('Profile page: key regeneration (Requirement 10.5)', () => {
  it('updates the key dates and clears the soon notice', async () => {
    const first = profileBody({ keyExpiresAt: isoFromNow(5 * DAY_MS) });
    const regenerated = {
      apiKey: 'test-only-key-value',
      createdAt: isoFromNow(0),
      keyExpiresAt: isoFromNow(120 * DAY_MS)
    };
    await mountProfile({ profile: first, regenerate: regenerated });
    expect(el('key-expiry-notice').classList.contains('visible')).toBe(true);
    expect(isHidden('key-expiry-notice')).toBe(false);

    el('regen-btn').click();
    await flush();

    expect(el('new-key-value').textContent).toBe('test-only-key-value');
    expect(el('key-issued').textContent).toBe(dateText(regenerated.createdAt));
    expect(el('key-expires').textContent).toBe(dateText(regenerated.keyExpiresAt));
    expect(el('key-expiry-notice').textContent).toBe('');
    expect(el('key-expiry-notice').classList.contains('visible')).toBe(false);
    expect(isHidden('key-expiry-notice')).toBe(true);
  });

  it('clears the expired notice after regeneration', async () => {
    const first = profileBody({ keyExpiresAt: isoFromNow(-1 * DAY_MS), keyState: 'expired' });
    await mountProfile({
      profile: first,
      regenerate: { apiKey: 'test-only-key-value', createdAt: isoFromNow(0), keyExpiresAt: isoFromNow(120 * DAY_MS) }
    });
    expect(el('key-expiry-notice').textContent).toContain('expired on');
    expect(isHidden('key-expiry-notice')).toBe(false);

    el('regen-btn').click();
    await flush();

    expect(el('key-expiry-notice').textContent).toBe('');
    expect(isHidden('key-expiry-notice')).toBe(true);
  });
});

describe('Profile page: empty key expiry notice is not shown (Requirement 10, task 14)', () => {
  /**
   * Add the site stylesheet to the jsdom document so `getComputedStyle` applies the real cascade.
   *
   * @returns {HTMLStyleElement} The style element, removed by the caller
   */
  function addSiteStylesheet() {
    const style = document.createElement('style');
    style.textContent = readFileSync(CSS_PATH, 'utf8');
    document.head.appendChild(style);
    return style;
  }

  let style = null;

  afterEach(() => {
    if (style) {
      style.remove();
      style = null;
    }
  });

  it('has the hidden class in the markup before any key state is known', () => {
    const doc = new DOMParser().parseFromString(loadPage(HTML_PATH), 'text/html');
    const notice = doc.getElementById('key-expiry-notice');
    expect(notice.classList.contains('hidden')).toBe(true);
    expect(notice.textContent).toBe('');
  });

  it('computes display none for the empty notice and not none for a filled one with index.css', async () => {
    style = addSiteStylesheet();
    await mountProfile({ profile: profileBody() });

    const notice = el('key-expiry-notice');
    expect(notice.textContent).toBe('');
    expect(window.getComputedStyle(notice).display).toBe('none');

    // Control: without `hidden`, `.alert-warning` shows the empty box (the cause of the defect).
    notice.classList.remove('hidden');
    expect(window.getComputedStyle(notice).display).toBe('block');
    document.body.innerHTML = '';

    await mountProfile({ profile: profileBody({ keyExpiresAt: isoFromNow(3 * DAY_MS) }) });
    const filled = el('key-expiry-notice');
    expect(filled.textContent).toContain('Your API key expires on');
    expect(window.getComputedStyle(filled).display).not.toBe('none');
  });
});

describe('Profile page: upgrade section (CP15)', () => {
  const TIERS = ['registered', 'paid', 'private'];
  const SOURCES = [
    { source: 'profile response', withEndDate: false },
    { source: 'profile response', withEndDate: true },
    // The JWT fallback has no end date: the page passes tierExpiresAt null.
    { source: 'JWT fallback', withEndDate: false }
  ];
  const CASES = TIERS.flatMap((tier) => SOURCES.map((s) => ({ tier, ...s })));

  it('is hidden in the markup before any tier is known', () => {
    const html = loadPage(HTML_PATH);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.getElementById('upgrade-section').classList.contains('hidden')).toBe(true);
  });

  it.each(CASES)('$tier from $source (end date: $withEndDate): visible only for registered', async ({ tier, source, withEndDate }) => {
    if (source === 'profile response') {
      await mountProfile({
        profile: profileBody({ tier, tierExpiresAt: withEndDate ? isoFromNow(30 * DAY_MS) : null })
      });
    } else {
      await mountProfile({
        profile: { error: 'boom' },
        profileStatus: 500,
        claims: { email: 'jwt-user@example.com', 'custom:tier': tier }
      });
    }

    expect(el('current-tier').textContent).toBe(tier.charAt(0).toUpperCase() + tier.slice(1));
    expect(isHidden('upgrade-section')).toBe(tier !== 'registered');
  });
});
