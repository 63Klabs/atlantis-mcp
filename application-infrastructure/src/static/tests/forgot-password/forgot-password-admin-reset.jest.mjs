/** @jest-environment jsdom */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { resolve } from 'path';
import { loadPage, setupCognitoMock, executePageScripts } from '../helpers/load-page.mjs';

/**
 * Tests for the `admin-reset` query parameter on the real forgot-password page. After an
 * administrator resets a password, the login page sends the user here with
 * `?admin-reset=<encoded email>`. A plausible email pre-fills the field and shows a notice;
 * anything else is ignored and the page behaves as it does without the parameter.
 *
 * The suite loads `public/forgot-password/index.html` with `loadPage` and runs its scripts with
 * `executePageScripts`. No network.
 *
 * Validates: Requirements 14.2, 18.4
 */

const HTML_PATH = resolve(import.meta.dirname, '../../public/forgot-password/index.html');

const NOTICE_TEXT = 'An administrator requested a password reset for your account. Send a reset code, then enter it with a new password.';

/**
 * Load the page with the given query string and run its scripts.
 *
 * @param {string} search - Query string including the leading "?", or "" for none
 */
function mountPage(search) {
  window.history.replaceState(null, '', '/forgot-password/' + search);
  setupCognitoMock();
  const html = loadPage(HTML_PATH);
  document.body.innerHTML = html.match(/<body>([\s\S]*?)<\/body>/)[1];
  executePageScripts(html, HTML_PATH);
}

/**
 * Load the page with `admin-reset` set to a raw value (the helper encodes it).
 *
 * @param {string} value - Raw parameter value
 */
function mountWithParameter(value) {
  mountPage('?admin-reset=' + encodeURIComponent(value));
}

/**
 * Assert the page behaves as it does without the parameter.
 */
function expectNoticeAbsent() {
  const info = document.getElementById('admin-reset-info');
  expect(info.textContent).toBe('');
  expect(info.classList.contains('visible')).toBe(false);
  expect(document.getElementById('email').value).toBe('');
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  document.body.innerHTML = '';
  delete window.AmazonCognitoIdentity;
  delete window.PasswordValidator;
});

describe('Forgot-password page: admin-reset parameter (Requirement 14.2)', () => {
  it('fills the email and shows the notice for a valid value', () => {
    mountWithParameter('person+tag@example.com');

    expect(document.getElementById('email').value).toBe('person+tag@example.com');
    const info = document.getElementById('admin-reset-info');
    expect(info.textContent).toBe(NOTICE_TEXT);
    expect(info.classList.contains('visible')).toBe(true);
  });

  it('enables the request button after the parameter is handled', () => {
    mountWithParameter('person@example.com');

    expect(document.getElementById('reset-btn').disabled).toBe(false);
    expect(document.getElementById('confirm-btn').disabled).toBe(false);
  });

  it('accepts a value of 254 characters', () => {
    const email = 'a'.repeat(254 - '@example.com'.length) + '@example.com';
    expect(email).toHaveLength(254);
    mountWithParameter(email);

    expect(document.getElementById('email').value).toBe(email);
    expect(document.getElementById('admin-reset-info').classList.contains('visible')).toBe(true);
  });

  it.each([
    ['without an at sign', 'not-an-email'],
    ['with a space', 'per son@example.com'],
    ['with two at signs', 'a@b@example.com'],
    ['with nothing after the at sign', 'person@'],
    ['with nothing before the at sign', '@example.com']
  ])('ignores an invalid value %s', (_label, value) => {
    mountWithParameter(value);

    expectNoticeAbsent();
  });

  it('ignores an empty value', () => {
    mountPage('?admin-reset=');

    expectNoticeAbsent();
  });

  it('ignores a value of 255 characters', () => {
    const email = 'a'.repeat(255 - '@example.com'.length) + '@example.com';
    expect(email).toHaveLength(255);
    mountWithParameter(email);

    expectNoticeAbsent();
  });

  it.each([
    ['an img tag', '<img src=x onerror=alert(1)>@example.com'],
    ['a script tag', '<script>alert(1)</script>'],
    ['an encoded tag', '&lt;b&gt;bold&lt;/b&gt;']
  ])('ignores HTML-like %s and adds no element', (_label, value) => {
    mountWithParameter(value);

    expectNoticeAbsent();
    expect(document.querySelector('#request-step img')).toBeNull();
    expect(document.querySelectorAll('script').length).toBe(
      new DOMParser().parseFromString(loadPage(HTML_PATH), 'text/html').querySelectorAll('script').length
    );
  });

  it('never parses an accepted value as HTML', () => {
    const value = '<b>@example.com';
    mountWithParameter(value);

    expect(document.getElementById('email').value).toBe(value);
    expect(document.getElementById('admin-reset-info').textContent).toBe(NOTICE_TEXT);
    expect(document.querySelector('#request-step b')).toBeNull();
  });

  it('behaves as it does today when the parameter is absent', () => {
    mountPage('');

    expectNoticeAbsent();
    expect(document.getElementById('reset-btn').disabled).toBe(false);
  });

  it('ignores a parameter with another name', () => {
    mountPage('?email=person%40example.com');

    expectNoticeAbsent();
  });
});
