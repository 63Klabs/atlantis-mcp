'use strict';

/**
 * Loader for the `tier-common` Lambda Layer: the tier end-date rule (`effective-tier.js`), the
 * rate-limit window and Sessions key rule (`rate-window.js`), and the API key expiry and
 * account lifetime rules (`key-expiry.js`).
 *
 * Neither function declares the layer as an npm dependency; the layer is attached at runtime
 * and extracted to `/opt/nodejs`. This module is identical in the Read Function and the Auth
 * Function (specs 0-0-7-lapsed-tier-downgrade, Design 5,
 * 0-0-8-rate-limit-record-shared-across-tiers, and
 * 0-0-9-api-key-expiry-and-profile-updates, Design 1.3).
 *
 * @module utils/tier-common
 */

/**
 * Lambda mount path for layer modules. Tests override it with `TIER_COMMON_LAYER_PATH`
 * (set in each function's `jest.setup.js`) so the real layer modules load locally.
 *
 * @constant {string}
 */
const DEFAULT_TIER_COMMON_LAYER_PATH = '/opt/nodejs';

/**
 * Load the three tier-common layer modules and return their exports as one object.
 *
 * Fails the cold start when any module is missing: there is deliberately no local
 * fallback copy (spec 0-0-7-lapsed-tier-downgrade, Requirement 6.6).
 *
 * @returns {Object} The exports of effective-tier.js, rate-window.js, and key-expiry.js
 * @throws {Error} When a module cannot be resolved
 * @example
 * const TierCommon = require('./tier-common');
 * TierCommon.computeEffectiveTier('paid', '2026-01-01T00:00:00Z').tier; // 'registered'
 * TierCommon.resolveTierLimits(limits, 'gold').tier; // 'public'
 */
function loadTierCommon() {
  // >! Base path from a fixed env var with a safe default; the module names are constants,
  // >! never request input, so this is not a dynamic-require injection risk.
  const base = process.env.TIER_COMMON_LAYER_PATH || DEFAULT_TIER_COMMON_LAYER_PATH;
  const effectiveTier = require(`${base}/effective-tier`);
  const rateWindow = require(`${base}/rate-window`);
  const keyExpiry = require(`${base}/key-expiry`);
  return Object.assign({}, effectiveTier, rateWindow, keyExpiry);
}

module.exports = loadTierCommon();
