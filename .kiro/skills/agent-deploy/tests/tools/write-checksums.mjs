// Writes scripts/CHECKSUMS for the agent-deploy kit (tasks.md task 1.8).
//
// One `sha256  path` line (two spaces) for every file under scripts/ except CHECKSUMS itself,
// sorted by path, with paths relative to scripts/. Run it after every edit under scripts/ and
// before any test that spawns the kit: ad.mjs refuses to run on a stale CHECKSUMS. This tool lives
// outside scripts/, so it is not checksummed itself. Never edit CHECKSUMS by hand.
//
// Usage: node tests/tools/write-checksums.mjs [kit-dir]
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_KIT_DIR = resolve(HERE, '..', '..');

function listFiles(dir, prefix = '') {
  const found = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    const stat = lstatSync(join(dir, name));
    if (stat.isDirectory()) {
      found.push(...listFiles(join(dir, name), rel));
    } else if (stat.isFile()) {
      found.push(rel);
    } else {
      // >! A symbolic link or special file under scripts/ could point the hash at another file.
      throw new Error(`scripts/${rel} is not a regular file`);
    }
  }
  return found;
}

/**
 * Compute the CHECKSUMS text for a kit directory.
 *
 * @param {string} [kitDir] - The kit directory (default: the kit this tool belongs to)
 * @returns {string} The file text: sorted `sha256  path` lines, each ending with a newline
 * @example
 * const text = buildChecksums();
 */
export function buildChecksums(kitDir = DEFAULT_KIT_DIR) {
  const scriptsDir = join(kitDir, 'scripts');
  const paths = listFiles(scriptsDir).filter((rel) => rel !== 'CHECKSUMS');
  // Sort by code unit, so the order does not depend on the locale.
  paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return paths
    .map((rel) => `${createHash('sha256').update(readFileSync(join(scriptsDir, rel))).digest('hex')}  ${rel}\n`)
    .join('');
}

/**
 * Write scripts/CHECKSUMS for a kit directory.
 *
 * @param {string} [kitDir] - The kit directory (default: the kit this tool belongs to)
 * @returns {number} The number of files listed
 * @example
 * writeChecksums('/work/project/.kiro/skills/agent-deploy');
 */
export function writeChecksums(kitDir = DEFAULT_KIT_DIR) {
  const text = buildChecksums(kitDir);
  writeFileSync(join(kitDir, 'scripts', 'CHECKSUMS'), text);
  return text.split('\n').filter((entryLine) => entryLine !== '').length;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const count = writeChecksums(process.argv[2] === undefined ? DEFAULT_KIT_DIR : resolve(process.argv[2]));
  process.stdout.write(`CHECKSUMS written: ${count} files\n`);
}
