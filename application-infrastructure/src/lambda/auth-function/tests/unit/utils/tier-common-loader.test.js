/**
 * Unit Tests for the tier-common loader
 *
 * Feature: 0-0-9-api-key-expiry-and-profile-updates, Task 3.2
 *
 * Checks that `utils/tier-common.js` exposes every export of the three layer modules
 * (`effective-tier.js`, `rate-window.js`, `key-expiry.js`) with the same value, and that
 * the Read Function and Auth Function loader files stay byte-identical.
 *
 * Requirements: 1.7
 */
'use strict';

const fs = require('fs');
const path = require('path');

const LAMBDA_DIR = path.resolve(__dirname, '../../../..');
const LAYER_DIR = path.join(LAMBDA_DIR, 'layers', 'tier-common', 'nodejs');
const LAYER_MODULES = ['effective-tier', 'rate-window', 'key-expiry'];
const READ_LOADER = path.join(LAMBDA_DIR, 'read-function', 'utils', 'tier-common.js');
const AUTH_LOADER = path.join(LAMBDA_DIR, 'auth-function', 'utils', 'tier-common.js');

describe('tier-common loader (Auth Function)', () => {
  // >! The loader reads TIER_COMMON_LAYER_PATH (set in jest.setup.js) so the real layer loads.
  const TierCommon = require('../../../utils/tier-common');

  test.each(LAYER_MODULES)('exposes every export of %s with the same value', (name) => {
    const layerExports = require(path.join(LAYER_DIR, name));
    const exportNames = Object.keys(layerExports);

    expect(exportNames.length).toBeGreaterThan(0);
    for (const exportName of exportNames) {
      expect(Object.prototype.hasOwnProperty.call(TierCommon, exportName)).toBe(true);
      expect(TierCommon[exportName]).toBe(layerExports[exportName]);
    }
  });

  test('exposes the new key-expiry exports', () => {
    for (const exportName of ['resolveKeyExpiry', 'computeKeyExpiresAt', 'computeAccountTtl', 'renewAccountTtl', 'KEY_STATE', 'DAY_MS']) {
      expect(TierCommon[exportName]).toBeDefined();
    }
  });

  test('the Read and Auth loader files are identical', () => {
    const readSource = fs.readFileSync(READ_LOADER, 'utf8');
    const authSource = fs.readFileSync(AUTH_LOADER, 'utf8');

    expect(readSource).toBe(authSource);
  });
});
