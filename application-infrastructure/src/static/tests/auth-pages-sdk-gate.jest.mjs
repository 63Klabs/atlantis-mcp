/** @jest-environment jsdom */

/**
 * Page tests: the auth pages keep their submit buttons closed until the Cognito SDK is ready.
 *
 * Validates: 0-0-8-pin-auth-page-cdn-script Requirements 3.1 to 3.3, 4.1 to 4.5, 6.1 to 6.7
 *
 * For each of the four auth pages (login, register, forgot-password, profile):
 * - every submit button carries `disabled` in the page markup;
 * - the page has a `<noscript>` note directly after its alert element;
 * - with the SDK mock installed, the page script enables every submit button, and
 *   only after it has attached its last event listener;
 * - with the SDK missing, the page script does not throw, shows the SDK-missing
 *   message, and leaves every submit button disabled.
 *
 * No network and no child process. `tests/helpers/load-page.mjs` is used as is.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from './helpers/load-page.mjs';

const SDK_MISSING_MESSAGE = 'This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page.';
const NOSCRIPT_TEXT = 'This page needs JavaScript to sign in, register, reset a password, or manage your account.';

const PAGES = [
  { name: 'login', file: 'login/index.html', alertId: 'login-error', submitIds: ['login-btn'] },
  { name: 'register', file: 'register/index.html', alertId: 'register-error', submitIds: ['register-btn', 'verify-btn'] },
  { name: 'forgot-password', file: 'forgot-password/index.html', alertId: 'reset-error', submitIds: ['reset-btn', 'confirm-btn'] },
  { name: 'profile', file: 'profile/index.html', alertId: 'profile-error', submitIds: ['voucher-btn', 'change-password-btn'] }
];

/**
 * Resolve the absolute path of a page under `public/`.
 *
 * @param {string} file - Page path relative to `public/`, for example `login/index.html`.
 * @returns {string} Absolute path to the page file.
 */
function pagePath(file) {
  return resolve(import.meta.dirname, '../public', file);
}

/**
 * Render a page's `<body>` content into the current jsdom document, as the
 * existing suites do. Scripts in the markup are not run.
 *
 * @param {string} html - Full page HTML returned by `loadPage`.
 * @returns {void}
 */
function renderBody(html) {
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
}

/**
 * Parse page markup into a separate document without running any script.
 *
 * @param {string} html - Full page HTML returned by `loadPage`.
 * @returns {Document} The parsed document.
 */
function parseMarkup(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}

/**
 * Install a Cognito mock with a signed-in user and a valid session, and stub
 * `window.fetch` with a 200 profile response, so the profile page script runs
 * to its last statement. Same shape as `buildCognitoMock()` and
 * `stubProfileFetch()` in `tests/profile/change-password.jest.mjs`.
 *
 * @returns {void}
 */
function installSignedInProfileMock() {
  const session = {
    isValid: jest.fn().mockReturnValue(true),
    getIdToken: jest.fn().mockReturnValue({
      getJwtToken: jest.fn().mockReturnValue('mock-jwt-token')
    })
  };
  const cognitoUser = {
    changePassword: jest.fn(),
    getSession: jest.fn().mockImplementation((callback) => {
      callback(null, session);
    }),
    signOut: jest.fn()
  };
  window.AmazonCognitoIdentity = {
    CognitoUserPool: jest.fn().mockImplementation(() => ({
      signUp: jest.fn(),
      getCurrentUser: jest.fn().mockReturnValue(cognitoUser)
    })),
    CognitoUser: jest.fn().mockImplementation(() => cognitoUser),
    CognitoUserAttribute: jest.fn().mockImplementation((data) => data),
    AuthenticationDetails: jest.fn().mockImplementation((data) => data)
  };
  window.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: jest.fn().mockResolvedValue({
      email: 'test@example.com',
      tier: 'registered',
      tierExpiresAt: null,
      rateLimits: {
        limit: 100,
        windowMinutes: 60,
        remaining: 50,
        windowResetAt: Math.floor(Date.now() / 1000) + 3600
      }
    })
  });
}

describe.each(PAGES)('$name page: SDK gate', ({ name, file, alertId, submitIds }) => {
  const path = pagePath(file);

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    document.body.innerHTML = '';
    delete window.AmazonCognitoIdentity;
    delete window.PasswordValidator;
    delete window.fetch;
  });

  it('buttons start disabled in markup', () => {
    const doc = parseMarkup(loadPage(path));
    for (const id of submitIds) {
      const button = doc.getElementById(id);
      expect(button).not.toBeNull();
      expect(button.hasAttribute('disabled')).toBe(true);
    }
  });

  it('noscript note present', () => {
    const doc = parseMarkup(loadPage(path));
    const notes = doc.querySelectorAll('noscript');
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain(NOSCRIPT_TEXT);
    expect(notes[0].previousElementSibling).not.toBeNull();
    expect(notes[0].previousElementSibling.id).toBe(alertId);
  });

  it('SDK loaded: buttons enabled', async () => {
    if (name === 'profile') {
      installSignedInProfileMock();
    } else {
      setupCognitoMock();
    }
    const html = loadPage(path);
    renderBody(html);
    executePageScripts(html, path);
    await Promise.resolve();

    for (const id of submitIds) {
      expect(document.getElementById(id).disabled).toBe(false);
    }
    expect(document.getElementById(alertId).textContent).not.toBe(SDK_MISSING_MESSAGE);
  });

  it('SDK loaded: buttons stay disabled until the last event listener is attached', () => {
    if (name === 'profile') {
      installSignedInProfileMock();
    } else {
      setupCognitoMock();
    }
    const html = loadPage(path);
    renderBody(html);

    // Record, at every listener attachment, which submit buttons are already enabled.
    // The enabling statement must be the page script's last statement, so none may be.
    const enabledAtAttach = [];
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    const attachSpy = jest.spyOn(EventTarget.prototype, 'addEventListener')
      .mockImplementation(function (...args) {
        enabledAtAttach.push(...submitIds.filter((id) => document.getElementById(id).disabled === false));
        return originalAddEventListener.apply(this, args);
      });
    executePageScripts(html, path);
    const attachCount = attachSpy.mock.calls.length;
    attachSpy.mockRestore();

    expect(attachCount).toBeGreaterThan(0);
    expect(enabledAtAttach).toEqual([]);
  });

  it('SDK missing: message shown, buttons stay disabled', () => {
    delete window.AmazonCognitoIdentity;
    const html = loadPage(path);
    renderBody(html);
    expect(() => executePageScripts(html, path)).not.toThrow();

    const alert = document.getElementById(alertId);
    expect(alert.textContent).toBe(SDK_MISSING_MESSAGE);
    expect(alert.classList.contains('visible')).toBe(true);
    for (const id of submitIds) {
      expect(document.getElementById(id).disabled).toBe(true);
    }
    if (name === 'profile') {
      expect(document.getElementById('loading').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('profile-content').classList.contains('hidden')).toBe(true);
    }
  });
});
