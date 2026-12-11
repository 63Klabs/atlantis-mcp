/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from './helpers/load-page.mjs';

/**
 * Tests for unverified-account handling on the real login page.
 *
 * The suite loads `public/login/index.html` with `loadPage` and runs its scripts with
 * `executePageScripts`, so a change to the page changes what is tested. It does not keep a
 * copy of the page's script.
 *
 * Validates: Requirements 4.1, 4.2, 4.4, 4.5 of the unverified-account login flow, and
 * Requirement 16 of 0-0-8-prune-tests-and-ensure-automation.
 */
const LOGIN_PAGE = resolve(import.meta.dirname, '../public/login/index.html');

let mockAuthenticateUser;
let mockResendConfirmationCode;
let consoleErrorSpy;
let setTimeoutSpy;

beforeEach(() => {
  jest.useFakeTimers();
  setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
  consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  mockAuthenticateUser = jest.fn();
  mockResendConfirmationCode = jest.fn();
  // The SDK mock must exist before the page script runs (the page's SDK gate returns early without it)
  setupCognitoMock({ authenticateUser: mockAuthenticateUser, resendConfirmationCode: mockResendConfirmationCode });
  const html = loadPage(LOGIN_PAGE);
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, LOGIN_PAGE);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  delete window.AmazonCognitoIdentity;
  delete window.PasswordValidator;
  document.body.innerHTML = '';
});

/**
 * Number of jsdom "Not implemented: navigation" reports so far.
 *
 * jsdom cannot navigate. Assigning `window.location.href` to the document's current URL reports
 * nothing; assigning any other URL reports `Not implemented: navigation` through `console.error`.
 *
 * @returns {number} Count of navigation reports
 */
function navigationReports() {
  return consoleErrorSpy.mock.calls.filter(([e]) => String(e && e.message ? e.message : e).includes('Not implemented: navigation')).length;
}

/**
 * The callback the page scheduled with setTimeout(…, 2000), for the redirect.
 *
 * @returns {Function} The scheduled callback
 */
function scheduledRedirect() {
  const call = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 2000);
  expect(call).toBeDefined();
  return call[0];
}

/**
 * Assert that the scheduled redirect assigns exactly `expectedUrl`: from another URL it
 * navigates (one report), and from `expectedUrl` itself it does not (no new report).
 *
 * @param {string} expectedUrl - Path and query the page should redirect to
 */
function expectRedirectTo(expectedUrl) {
  const redirect = scheduledRedirect();
  const before = navigationReports();
  window.history.replaceState(null, '', '/login/');
  redirect();
  expect(navigationReports()).toBe(before + 1);
  window.history.replaceState(null, '', expectedUrl);
  redirect();
  expect(navigationReports()).toBe(before + 1);
}

/**
 * Fill the real form and submit it.
 *
 * @param {string} [email] - Email address to enter
 * @param {string} [password] - Password to enter
 */
function fillAndSubmitForm(email = 'test@example.com', password = 'Password123!') {
  document.getElementById('email').value = email;
  document.getElementById('password').value = password;
  document.getElementById('login-form').dispatchEvent(new Event('submit'));
}

/**
 * Make Cognito report an unconfirmed user for the submitted login.
 */
function triggerUserNotConfirmed() {
  const callbacks = mockAuthenticateUser.mock.calls[0][1];
  callbacks.onFailure({ code: 'UserNotConfirmedException' });
}

/**
 * Finish the resend request the page started.
 *
 * @param {Object|null} error - Error for a failed resend, or null for a successful one
 */
function finishResend(error) {
  const resendCallback = mockResendConfirmationCode.mock.calls[0][0];
  resendCallback(error);
}

describe('Login Page - Unverified Account Handling', () => {
  it('enables the login button once the page scripts have run', () => {
    expect(document.getElementById('login-btn').disabled).toBe(false);
  });

  describe('UserNotConfirmedException triggers resend flow with form disabled', () => {
    /**
     * Validates: Requirements 4.1
     */
    it('should disable email input when UserNotConfirmedException is received', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      expect(document.getElementById('email').disabled).toBe(true);
    });

    it('should disable password input when UserNotConfirmedException is received', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      expect(document.getElementById('password').disabled).toBe(true);
    });

    it('should disable login button when UserNotConfirmedException is received', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      expect(document.getElementById('login-btn').disabled).toBe(true);
    });

    it('should call resendConfirmationCode when UserNotConfirmedException is received', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      expect(mockResendConfirmationCode).toHaveBeenCalledTimes(1);
    });
  });

  describe('Successful resend shows info message for 2s then redirects', () => {
    /**
     * Validates: Requirements 4.2, 4.5
     */
    it('should show info message when resend succeeds', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      finishResend(null);

      const loginError = document.getElementById('login-error');
      expect(loginError.textContent).toBe('A new verification code has been sent. Redirecting to verification...');
      expect(loginError.classList.contains('alert-info')).toBe(true);
      expect(loginError.classList.contains('visible')).toBe(true);
    });

    it('should redirect after 2 seconds when resend succeeds', () => {
      fillAndSubmitForm('user@test.com');
      triggerUserNotConfirmed();
      finishResend(null);
      const before = navigationReports();

      // Not redirected before 2 seconds
      jest.advanceTimersByTime(1999);
      expect(navigationReports()).toBe(before);

      // Redirected at 2 seconds
      jest.advanceTimersByTime(1);
      expect(navigationReports()).toBe(before + 1);
    });
  });

  describe('Redirect URL includes ?verify=<email> parameter', () => {
    /**
     * Validates: Requirements 4.2
     */
    it('should encode email with encodeURIComponent in redirect URL', () => {
      const email = 'user+special@test.com';
      fillAndSubmitForm(email);
      triggerUserNotConfirmed();
      finishResend(null);

      expectRedirectTo('/register/?verify=' + encodeURIComponent(email));
    });

    it('should include the correct email in the verify query parameter', () => {
      const email = 'another@example.org';
      fillAndSubmitForm(email);
      triggerUserNotConfirmed();
      finishResend(null);

      expectRedirectTo('/register/?verify=another%40example.org');
    });
  });

  describe('Failed resend re-enables form with error message', () => {
    /**
     * Validates: Requirements 4.4
     */
    it('should re-enable email input when resend fails', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      finishResend({ message: 'Some error' });
      expect(document.getElementById('email').disabled).toBe(false);
    });

    it('should re-enable password input when resend fails', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      finishResend({ message: 'Some error' });
      expect(document.getElementById('password').disabled).toBe(false);
    });

    it('should re-enable login button with "Log In" text when resend fails', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      finishResend({ message: 'Some error' });

      const loginBtn = document.getElementById('login-btn');
      expect(loginBtn.disabled).toBe(false);
      expect(loginBtn.textContent).toBe('Log In');
    });

    it('should show error message when resend fails', () => {
      fillAndSubmitForm();
      triggerUserNotConfirmed();
      finishResend({ message: 'Some error' });

      const loginError = document.getElementById('login-error');
      expect(loginError.textContent).toBe('Could not send verification code. Please try again or contact support.');
      expect(loginError.classList.contains('visible')).toBe(true);
    });
  });
});
