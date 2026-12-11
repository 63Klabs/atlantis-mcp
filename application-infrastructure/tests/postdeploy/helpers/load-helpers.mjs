import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/**
 * Absolute path of a file or directory under application-infrastructure/.
 *
 * @param {string} relative - Path relative to application-infrastructure/
 * @returns {string} Absolute path
 * @example
 * const settingsPath = infraPath('src/static/settings.json');
 */
export const infraPath = (relative) =>
  fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

/**
 * Load a CommonJS helper from postdeploy-scripts/ without changing it.
 *
 * Requiring a helper has no side effect: its command line entry runs only when the file
 * is executed directly.
 *
 * @param {'apply-settings'|'settings-loader'|'docs-nav-helpers'|'resolve-and-render-spec'} name - Helper file name without .js
 * @returns {Object} The helper's module.exports
 * @example
 * const { loadSettings } = loadHelper('settings-loader');
 */
export function loadHelper(name) {
  return require(infraPath(`postdeploy-scripts/${name}.js`));
}

/**
 * Read and parse src/static/settings.json.
 *
 * @returns {Object} Parsed settings with `default`, `beta`, and `prod` keys
 * @example
 * const settings = readSettings();
 */
export function readSettings() {
  return JSON.parse(fs.readFileSync(infraPath('src/static/settings.json'), 'utf8'));
}
