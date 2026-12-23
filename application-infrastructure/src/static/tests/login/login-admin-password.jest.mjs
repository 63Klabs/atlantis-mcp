/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from '../helpers/load-page.mjs';

/**
 * Tests for the new-password step on the real login page: an administrator-set temporary
 * password makes Cognito answer with a `newPasswordRequired` challenge, and the page completes
 * it with `completeNewPasswordChallenge`.
 *
 * The suite loads `public/login/index.html` with `loadPage` and runs its scripts with
 * `executePageScripts`. No network, and the clock is fake.
 *
 * Validates: Requirements 13.1 to 13.8, 14.1, 14.3, 14.4, 18.4
 */

const LOGIN_PAGE = resolve(import.meta.dirname, '../../public/login/index.html');

const EMAIL = 'person+tag@example.com';
const TEMP_PASSWORD = 'Temp0rary!Pass';
const NEW_PASSWORD = 'Str0ng!Passw0rd';
const SDK_MISSING_MESSAGE = 'This page could not load a required sign-in script. Check your network connection or any content blocker, then reload the page.';
const SERVER_MESSAGE = 'server-side detail that must never reach the page';
const SESSION_EXPIRED_MESSAGE = 'Your sign-in session expired or could not be completed. Sign in again with your temporary password.';

let mockAuthenticateUser;
let mockCompleteChallenge;
let mockResendConfirmationCode;
let authenticatedInstances;
let challengedInstances;
let consoleErrorSpy;
let setTimeoutSpy;

/**
 * Install the SDK mock, load the login page, and run its scripts.
 *
 * `authenticateUser` and `completeNewPasswordChallenge` record `this`, so a test can check that
 * the challenge is completed on the same CognitoUser instance that started the sign-in.
 */
function mountLogin() {
  authenticatedInstances = [];
  challengedInstances = [];
  mockAuthenticateUser = jest.fn(function recordAuthenticate() {
    authenticatedInstances.push(this);
  });
  mockCompleteChallenge = jest.fn(function recordChallenge() {
    challengedInstances.push(this);
  });
  mockResendConfirmationCode = jest.fn();
  setupCognitoMock({
    authenticateUser: mockAuthenticateUser,
    completeNewPasswordChallenge: mockCompleteChallenge,
    resendConfirmationCode: mockResendConfirmationCode
  });
  const html = loadPage(LOGIN_PAGE);
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, LOGIN_PAGE);
}

beforeEach(() => {
  jest.useFakeTimers();
  setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
  consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  mountLogin();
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
 * Shorthand for an element by id.
 *
 * @param {string} id - Element id
 * @returns {HTMLElement} The element
 */
function el(id) {
  return document.getElementById(id);
}

/**
 * Number of jsdom "Not implemented: navigation" reports so far. jsdom cannot navigate: assigning
 * `window.location.href` to the current URL reports nothing, and any other URL reports once.
 *
 * @returns {number} Count of navigation reports
 */
function navigationReports() {
  return consoleErrorSpy.mock.calls.filter(([e]) => String(e && e.message ? e.message : e).includes('Not implemented: navigation')).length;
}

/**
 * Assert that `trigger` assigns exactly `expectedUrl` to `window.location.href`: from another
 * URL it navigates (one report), and from `expectedUrl` itself it does not (no new report).
 *
 * @param {string} expectedUrl - Path and query the page should navigate to
 * @param {Function} trigger - Runs the page code that assigns the location; safe to run twice
 */
function expectNavigationTo(expectedUrl, trigger) {
  const before = navigationReports();
  window.history.replaceState(null, '', '/login/');
  trigger();
  expect(navigationReports()).toBe(before + 1);
  window.history.replaceState(null, '', expectedUrl);
  trigger();
  expect(navigationReports()).toBe(before + 1);
}

/**
 * Fill the sign-in form and submit it.
 *
 * @param {string} [email] - Email to enter
 * @param {string} [password] - Password to enter
 */
function submitSignIn(email = EMAIL, password = TEMP_PASSWORD) {
  el('email').value = email;
  el('password').value = password;
  el('login-form').dispatchEvent(new Event('submit', { cancelable: true }));
}

/**
 * The callbacks object the page passed to the first `authenticateUser` call.
 *
 * @returns {Object} Callbacks with onSuccess, onFailure, newPasswordRequired
 */
function signInCallbacks() {
  return mockAuthenticateUser.mock.calls[0][1];
}

/**
 * Sign in and let Cognito answer with the new-password challenge.
 */
function reachNewPasswordStep() {
  submitSignIn();
  signInCallbacks().newPasswordRequired({ email: 'ignored@example.com' }, { email: {} });
}

/**
 * Type into a field of the new-password step.
 *
 * @param {string} id - Input id
 * @param {string} value - Text to enter
 */
function typeInto(id, value) {
  el(id).value = value;
  el(id).dispatchEvent(new Event('input'));
}

/**
 * Enter a matching, policy-valid new password.
 *
 * @param {string} [password] - Password to enter in both fields
 */
function enterValidNewPassword(password = NEW_PASSWORD) {
  typeInto('new-password-input', password);
  typeInto('confirm-new-password-input', password);
}

/**
 * Submit the new-password form.
 */
function submitNewPassword() {
  el('new-password-form').dispatchEvent(new Event('submit', { cancelable: true }));
}

/**
 * The callbacks object the page passed to `completeNewPasswordChallenge`.
 *
 * @returns {Object} Callbacks with onSuccess and onFailure
 */
function challengeCallbacks() {
  return mockCompleteChallenge.mock.calls[0][2];
}

describe('Login page: new-password step (Requirements 13.1 to 13.3)', () => {
  it('starts with the step hidden and the sign-in form shown', () => {
    expect(el('new-password-step').classList.contains('hidden')).toBe(true);
    expect(el('login-form').classList.contains('hidden')).toBe(false);
  });

  it('shows the step, hides the sign-in form, and focuses the new-password field on newPasswordRequired', () => {
    reachNewPasswordStep();

    expect(el('new-password-step').classList.contains('hidden')).toBe(false);
    expect(el('login-form').classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe(el('new-password-input'));
    expect(el('password').value).toBe('');
    expect(el('new-password-btn').disabled).toBe(true);
  });

  it('keeps the button disabled until the validator passes', () => {
    reachNewPasswordStep();

    typeInto('new-password-input', 'short');
    expect(el('new-password-btn').disabled).toBe(true);
    expect(el('new-password-requirements').textContent).not.toBe('');

    typeInto('new-password-input', NEW_PASSWORD);
    expect(el('new-password-btn').disabled).toBe(true);

    typeInto('confirm-new-password-input', NEW_PASSWORD + 'x');
    expect(el('new-password-btn').disabled).toBe(true);
    expect(el('new-password-match-status').textContent).toContain('do not match');

    typeInto('confirm-new-password-input', NEW_PASSWORD);
    expect(el('new-password-btn').disabled).toBe(false);
    expect(el('new-password-match-status').textContent).toBe('Passwords match');

    typeInto('new-password-input', 'weak');
    expect(el('new-password-btn').disabled).toBe(true);
  });

  it('does not call the challenge when the form is submitted with an invalid password', () => {
    reachNewPasswordStep();
    typeInto('new-password-input', 'weak');
    submitNewPassword();

    expect(mockCompleteChallenge).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(el('new-password-input'));
  });
});

describe('Login page: completing the challenge (Requirements 13.4 to 13.6)', () => {
  it('calls completeNewPasswordChallenge on the same CognitoUser instance with {} as attributes', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();

    expect(mockCompleteChallenge).toHaveBeenCalledTimes(1);
    const [password, attributes, callbacks] = mockCompleteChallenge.mock.calls[0];
    expect(password).toBe(NEW_PASSWORD);
    expect(attributes).toEqual({});
    expect(typeof callbacks.onSuccess).toBe('function');
    expect(typeof callbacks.onFailure).toBe('function');
    expect(window.AmazonCognitoIdentity.CognitoUser).toHaveBeenCalledTimes(1);
    expect(authenticatedInstances).toHaveLength(1);
    expect(challengedInstances[0]).toBe(authenticatedInstances[0]);
    expect(el('new-password-btn').disabled).toBe(true);
  });

  it('redirects to /profile/ on success', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();

    expectNavigationTo('/profile/', () => challengeCallbacks().onSuccess({}));
  });

  it('stays on the step with a page-owned message on InvalidPasswordException', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();

    challengeCallbacks().onFailure({ code: 'InvalidPasswordException', message: SERVER_MESSAGE });

    expect(el('new-password-step').classList.contains('hidden')).toBe(false);
    expect(el('login-form').classList.contains('hidden')).toBe(true);
    expect(el('login-error').classList.contains('visible')).toBe(true);
    expect(el('login-error').textContent).toContain('does not meet the password requirements');
    expect(document.body.textContent).not.toContain(SERVER_MESSAGE);
    expect(el('new-password-input').value).toBe(NEW_PASSWORD);
    expect(el('new-password-btn').disabled).toBe(false);
    expect(document.activeElement).toBe(el('new-password-input'));
  });

  it('returns to sign-in with the email kept on NotAuthorizedException', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();

    challengeCallbacks().onFailure({ code: 'NotAuthorizedException', message: SERVER_MESSAGE });

    expect(el('new-password-step').classList.contains('hidden')).toBe(true);
    expect(el('login-form').classList.contains('hidden')).toBe(false);
    expect(el('email').value).toBe(EMAIL);
    expect(el('password').value).toBe('');
    expect(el('new-password-input').value).toBe('');
    expect(el('confirm-new-password-input').value).toBe('');
    expect(el('login-error').textContent).toBe(SESSION_EXPIRED_MESSAGE);
    expect(document.body.textContent).not.toContain(SERVER_MESSAGE);
    expect(el('login-btn').disabled).toBe(false);
  });

  it('shows the page-owned message and not err.message for an unrecognized challenge failure', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();

    challengeCallbacks().onFailure({ code: 'SomethingElseException', message: SERVER_MESSAGE });

    expect(el('login-error').textContent).toBe(SESSION_EXPIRED_MESSAGE);
    expect(document.body.textContent).not.toContain(SERVER_MESSAGE);
    expect(el('login-form').classList.contains('hidden')).toBe(false);
  });

  it('can sign in again after a failed challenge', () => {
    reachNewPasswordStep();
    enterValidNewPassword();
    submitNewPassword();
    challengeCallbacks().onFailure({ code: 'NotAuthorizedException', message: SERVER_MESSAGE });

    submitSignIn(EMAIL, TEMP_PASSWORD);

    expect(mockAuthenticateUser).toHaveBeenCalledTimes(2);
  });
});

describe('Login page: nothing persisted during the step (Requirement 13.7)', () => {
  it('writes no storage or cookie and leaves the URL alone through the whole step', () => {
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
    const cookieSpy = jest.spyOn(document, 'cookie', 'set');
    const urlBefore = window.location.href;
    const reportsBefore = navigationReports();

    reachNewPasswordStep();
    typeInto('new-password-input', 'weak');
    enterValidNewPassword();
    submitNewPassword();
    challengeCallbacks().onFailure({ code: 'InvalidPasswordException', message: SERVER_MESSAGE });
    submitNewPassword();
    mockCompleteChallenge.mock.calls[1][2].onFailure({ code: 'NotAuthorizedException', message: SERVER_MESSAGE });

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(cookieSpy).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.location.href).toBe(urlBefore);
    expect(navigationReports()).toBe(reportsBefore);
  });
});

describe('Login page: PasswordResetRequiredException (Requirement 14.1)', () => {
  it('shows the notice and, after 2 s, goes to the forgot-password page with the encoded email', () => {
    submitSignIn();
    signInCallbacks().onFailure({ code: 'PasswordResetRequiredException', message: SERVER_MESSAGE });

    const notice = el('login-error');
    expect(notice.classList.contains('visible')).toBe(true);
    expect(notice.classList.contains('alert-info')).toBe(true);
    expect(notice.classList.contains('alert-error')).toBe(false);
    expect(notice.textContent).toContain('An administrator requires you to reset your password');
    expect(document.body.textContent).not.toContain(SERVER_MESSAGE);

    const before = navigationReports();
    jest.advanceTimersByTime(1999);
    expect(navigationReports()).toBe(before);

    const redirectCall = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 2000);
    expect(redirectCall).toBeDefined();
    expectNavigationTo(
      '/forgot-password/?admin-reset=' + encodeURIComponent(EMAIL),
      redirectCall[0]
    );
    expect(encodeURIComponent(EMAIL)).toBe('person%2Btag%40example.com');
  });
});

describe('Login page: existing sign-in branches stay as they were (Requirement 14.4)', () => {
  it('UserNotConfirmedException resends the code and redirects to verification after 2 s', () => {
    submitSignIn();
    signInCallbacks().onFailure({ code: 'UserNotConfirmedException' });
    expect(mockResendConfirmationCode).toHaveBeenCalledTimes(1);
    mockResendConfirmationCode.mock.calls[0][0](null);

    expect(el('login-error').textContent).toContain('A new verification code has been sent');
    const redirectCall = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 2000);
    expect(redirectCall).toBeDefined();
    expectNavigationTo('/register/?verify=' + encodeURIComponent(EMAIL), redirectCall[0]);
  });

  it.each(['NotAuthorizedException', 'UserNotFoundException'])('%s shows the same incorrect-credentials message with a link', (code) => {
    submitSignIn();
    signInCallbacks().onFailure({ code, message: SERVER_MESSAGE });

    const error = el('login-error');
    expect(error.textContent).toBe('Incorrect email or password. Forgot your password?');
    expect(error.querySelector('a').getAttribute('href')).toBe('/forgot-password/');
    expect(el('login-btn').disabled).toBe(false);
    expect(el('new-password-step').classList.contains('hidden')).toBe(true);
  });

  it('shows the page-owned message and not err.message for any other failure', () => {
    submitSignIn();
    signInCallbacks().onFailure({ code: 'TooManyRequestsException', message: SERVER_MESSAGE });

    expect(el('login-error').textContent).toBe('Sign-in failed. Please try again.');
    expect(document.body.textContent).not.toContain(SERVER_MESSAGE);
    expect(el('login-btn').disabled).toBe(false);
  });

  it('redirects to /profile/ on a normal success', () => {
    submitSignIn();
    expectNavigationTo('/profile/', () => signInCallbacks().onSuccess({}));
  });
});

describe('Login page: SDK missing (Requirement 14.4)', () => {
  it('shows the SDK message and leaves login-btn and new-password-btn disabled', () => {
    document.body.innerHTML = '';
    delete window.AmazonCognitoIdentity;
    const html = loadPage(LOGIN_PAGE);
    document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];

    expect(() => executePageScripts(html, LOGIN_PAGE)).not.toThrow();

    expect(el('login-error').textContent).toBe(SDK_MISSING_MESSAGE);
    expect(el('login-error').classList.contains('visible')).toBe(true);
    expect(el('login-btn').disabled).toBe(true);
    expect(el('new-password-btn').disabled).toBe(true);
    expect(el('new-password-step').classList.contains('hidden')).toBe(true);
  });
});
