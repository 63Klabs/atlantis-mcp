// Unit tests for error handling across all post-deploy scripts
// Validates: Requirements 1.5, 2.4, 2.5, 3.4, 4.5, 4.6, 7.3, 7.4, 7.5, 8.1
// 0-0-8-revive-postdeploy-tests Requirement 6: every numbered script is checked
import { describe, it, expect, beforeAll } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const SCRIPTS_DIR = path.resolve(
  __dirname,
  '../../../postdeploy-scripts'
);

// >! Glob postdeploy-scripts/[0-9][0-9]-*.sh, so a new numbered script is checked too
const SCRIPT_PATTERN = /^[0-9]{2}-.*\.sh$/;
const SCRIPTS = fs.readdirSync(SCRIPTS_DIR).filter((f) => SCRIPT_PATTERN.test(f)).sort();

/** What each script must satisfy. A script missing here fails a test (Requirement 6.5). */
const EXPECTATIONS = {
  '01-export-api-spec.sh': { hasErrorLines: true },
  '02-generate-api-docs.sh': { hasErrorLines: true },
  '03-generate-markdown-docs.sh': { hasErrorLines: true },
  '04-consolidate-and-deploy.sh': { hasErrorLines: true },
  // 05 has no ERROR: lines by design: the Verifier owns WARN and ERROR (05-verify-deployment.sh:19)
  '05-verify-deployment.sh': { hasErrorLines: false }
};

describe('Post-deploy scripts error handling', () => {
  const scriptContents = {};

  beforeAll(() => {
    for (const script of SCRIPTS) {
      const filePath = path.join(SCRIPTS_DIR, script);
      scriptContents[script] = fs.readFileSync(filePath, 'utf8');
    }
  });

  it('finds at least one numbered script', () => {
    expect(SCRIPTS.length).toBeGreaterThan(0);
  });

  it('every numbered script is listed in the expectations table', () => {
    // The failure message names the script that has no entry
    expect(SCRIPTS.filter((script) => !(script in EXPECTATIONS))).toEqual([]);
  });

  it('all scripts should exist in postdeploy-scripts/', () => {
    for (const script of Object.keys(EXPECTATIONS)) {
      const filePath = path.join(SCRIPTS_DIR, script);
      expect(fs.existsSync(filePath)).toBe(true);
    }
  });

  describe.each(SCRIPTS)('%s', (script) => {
    it('should use set -euo pipefail', () => {
      expect(scriptContents[script]).toMatch(/set\s+-euo\s+pipefail/);
    });

    it('should use the correct logging prefix', () => {
      // Derived from the file name: 05-verify-deployment.sh gives [05-verify-deployment]
      const expectedPrefix = `[${script.replace(/\.sh$/, '')}]`;
      expect(scriptContents[script]).toContain(expectedPrefix);
    });

    it('has valid bash syntax (bash -n)', () => {
      // >! execFileSync with an argument array: no shell interprets the file name
      expect(() => {
        execFileSync('bash', ['-n', path.join(SCRIPTS_DIR, script)], {
          stdio: 'pipe',
          timeout: 10000
        });
      }).not.toThrow();
    }, 30000);

    it('should log ERROR messages to stderr', () => {
      // Every ERROR log line should redirect to stderr via >&2
      const errorLines = scriptContents[script]
        .split('\n')
        .filter((line) => line.includes('ERROR:'));
      if (EXPECTATIONS[script]?.hasErrorLines) {
        expect(errorLines.length).toBeGreaterThan(0);
      }
      for (const line of errorLines) {
        expect(line).toContain('>&2');
      }
    });
  });

  describe('01-export-api-spec.sh environment variable checks', () => {
    it('should check for PREFIX', () => {
      expect(scriptContents['01-export-api-spec.sh']).toContain('PREFIX');
      expect(scriptContents['01-export-api-spec.sh']).toMatch(
        /if\s+\[\[.*PREFIX/
      );
    });

    it('should check for PROJECT_ID', () => {
      expect(scriptContents['01-export-api-spec.sh']).toContain('PROJECT_ID');
      expect(scriptContents['01-export-api-spec.sh']).toMatch(
        /if\s+\[\[.*PROJECT_ID/
      );
    });

    it('should check for STAGE_ID', () => {
      expect(scriptContents['01-export-api-spec.sh']).toContain('STAGE_ID');
      expect(scriptContents['01-export-api-spec.sh']).toMatch(
        /if\s+\[\[.*STAGE_ID/
      );
    });
  });

  describe('04-consolidate-and-deploy.sh environment variable checks', () => {
    it('should check for S3_STATIC_HOST_BUCKET', () => {
      const content = scriptContents['04-consolidate-and-deploy.sh'];
      expect(content).toContain('S3_STATIC_HOST_BUCKET');
      expect(content).toMatch(/if\s+\[\[.*S3_STATIC_HOST_BUCKET/);
    });

    it('should check for STAGE_ID', () => {
      const content = scriptContents['04-consolidate-and-deploy.sh'];
      expect(content).toMatch(/if\s+\[\[.*STAGE_ID/);
    });
  });
});
