// Unit tests for buildspec-postdeploy.yml structure
// Validates: Requirements 1.1, 1.2, 1.3, 1.4, 9.1, 9.4
// 0-0-8-prune-tests-and-ensure-automation Requirements 11.4, 11.8: install without scripts, lint, tests,
// and the two all-scope audits, in that order

import { describe, it, expect, beforeAll } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

const BUILDSPEC_PATH = path.resolve(
  __dirname,
  '../../../buildspec-postdeploy.yml'
);

describe('buildspec-postdeploy.yml structure', () => {
  let buildspec;

  beforeAll(() => {
    const content = fs.readFileSync(BUILDSPEC_PATH, 'utf8');
    buildspec = yaml.load(content);
  });

  it('should be a valid YAML file with version 0.2', () => {
    expect(buildspec).toBeDefined();
    expect(buildspec.version).toBe(0.2);
  });

  it('should have install and build phases', () => {
    expect(buildspec.phases).toBeDefined();
    expect(buildspec.phases.install).toBeDefined();
    expect(buildspec.phases.build).toBeDefined();
  });

  describe('install phase', () => {
    it('should reference Redoc (loaded from CDN, not installed via npm)', () => {
      // Redoc is loaded from CDN at runtime in the generated HTML.
      // Verify the buildspec raw content contains a note about this.
      const rawContent = fs.readFileSync(BUILDSPEC_PATH, 'utf8');
      expect(rawContent).toContain('Redoc');
    });

    it('should install Pandoc via package manager', () => {
      const commands = buildspec.phases.install.commands;
      const hasPandocInstall = commands.some(
        (cmd) => typeof cmd === 'string' && cmd.includes('pandoc')
      );
      expect(hasPandocInstall).toBe(true);
    });
  });

  describe('pre_build phase', () => {
    // 0-0-8-revive-postdeploy-tests Requirement 8.1: this package pins its own block
    const VERIFIER_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy-verify"';
    // >! Exact string: includes('tests/postdeploy') also matches the verifier's postdeploy-verify path
    const POSTDEPLOY_CD = 'cd "$CODEBUILD_SRC_DIR/application-infrastructure/tests/postdeploy"';
    const POSTDEPLOY_BLOCK = [
      POSTDEPLOY_CD,
      'npm ci --include=dev --ignore-scripts',
      'npm run lint',
      'NODE_ENV=test npm test',
      'npm audit --include=dev --audit-level=critical',
      'npm audit --include=dev --audit-level=high || echo "WARN: npm audit (all scopes) found high-severity advisories; see Dependabot alerts"',
      'cd "$CODEBUILD_SRC_DIR"'
    ];
    let preBuild;
    let buildCommands;
    let start;

    beforeAll(() => {
      preBuild = buildspec.phases.pre_build.commands.map(String);
      buildCommands = buildspec.phases.build.commands.map(String);
      start = preBuild.indexOf(POSTDEPLOY_CD);
    });

    it('runs the post-deploy script tests as consecutive commands', () => {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(preBuild.slice(start, start + POSTDEPLOY_BLOCK.length)).toEqual(POSTDEPLOY_BLOCK);
    });

    it('runs them after the verifier tests', () => {
      const verifierCd = preBuild.indexOf(VERIFIER_CD);
      expect(verifierCd).toBeGreaterThanOrEqual(0);
      // The verifier's block is cd, install, lint, tests
      expect(preBuild[verifierCd + 3]).toBe('NODE_ENV=test npm test');
      expect(start).toBeGreaterThan(verifierCd + 3);
    });

    it('runs them last in pre_build', () => {
      expect(start + POSTDEPLOY_BLOCK.length).toBe(preBuild.length);
    });

    it('labels the block for the build log', () => {
      // The verification runbook finds the section in the build log by this line
      expect(preBuild[start - 1]).toBe('echo "--- Testing Post-Deploy Scripts ---"');
    });

    it('does not run them in the build phase', () => {
      expect(buildCommands).not.toContain(POSTDEPLOY_CD);
      expect(buildCommands).not.toContain('NODE_ENV=test npm test');
    });
  });

  describe('build phase', () => {
    let buildCommands;

    beforeAll(() => {
      buildCommands = buildspec.phases.build.commands;
    });

    it('should define PUBLIC_DOC_DIRS with default value including tools', () => {
      const publicDocDirsCmd = buildCommands.find(
        (cmd) =>
          typeof cmd === 'string' &&
          cmd.includes('PUBLIC_DOC_DIRS') &&
          cmd.includes('tools')
      );
      expect(publicDocDirsCmd).toBeDefined();
    });

    it('should include integration, use-cases, and troubleshooting in PUBLIC_DOC_DIRS default', () => {
      const publicDocDirsCmd = buildCommands.find(
        (cmd) =>
          typeof cmd === 'string' &&
          cmd.includes('export PUBLIC_DOC_DIRS')
      );
      expect(publicDocDirsCmd).toBeDefined();
      const defaultMatch = publicDocDirsCmd.match(/:-([^}]+)}/);
      expect(defaultMatch).not.toBeNull();
      const defaultValue = defaultMatch[1];
      expect(defaultValue).toMatch(/integration/);
      expect(defaultValue).toMatch(/use-cases/);
      expect(defaultValue).toMatch(/troubleshooting/);
    });

    it('should not include deployment or maintainer in PUBLIC_DOC_DIRS default', () => {
      const publicDocDirsCmd = buildCommands.find(
        (cmd) =>
          typeof cmd === 'string' &&
          cmd.includes('export PUBLIC_DOC_DIRS')
      );
      expect(publicDocDirsCmd).toBeDefined();
      const defaultMatch = publicDocDirsCmd.match(/:-([^}]+)}/);
      if (defaultMatch) {
        const defaultValue = defaultMatch[1];
        expect(defaultValue).not.toMatch(/deployment/);
        expect(defaultValue).not.toMatch(/maintainer/);
      }
    });

    it('should execute scripts in correct order', () => {
      const scriptCommands = buildCommands.filter(
        (cmd) =>
          typeof cmd === 'string' &&
          cmd.includes('bash') &&
          cmd.includes('postdeploy-scripts/')
      );

      expect(scriptCommands.length).toBe(5);

      // Verify ordering
      expect(scriptCommands[0]).toContain('01-export-api-spec.sh');
      expect(scriptCommands[1]).toContain('02-generate-api-docs.sh');
      expect(scriptCommands[2]).toContain('03-generate-markdown-docs.sh');
      expect(scriptCommands[3]).toContain('04-consolidate-and-deploy.sh');
      expect(scriptCommands[4]).toContain('05-verify-deployment.sh');
    });

    it('should invoke scripts with bash -e to halt on non-zero exit', () => {
      const scriptCommands = buildCommands.filter(
        (cmd) =>
          typeof cmd === 'string' &&
          cmd.includes('postdeploy-scripts/')
      );

      for (const cmd of scriptCommands) {
        expect(cmd).toMatch(/bash\s+-e\s+/);
      }
    });
  });
});
