/**
 * Security tests for the post-deploy script run helper.
 *
 * A test that runs a post-deploy script must never reach AWS: in the PostDeploy build the
 * process has the PostDeploy role's credentials and the real static bucket name, and script
 * 04 runs `aws s3 sync --delete`. These tests prove the child environment is built from an
 * allowlist, the stubs come first on PATH, and the parent's credentials and bucket never
 * reach the script.
 *
 * Validates: 0-0-8-revive-postdeploy-tests Requirements 3.5, 3.7, 3.9, 12.6
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  FAKE,
  buildEnv,
  callsOf,
  createSandbox,
  expectedCalls,
  removeSandbox,
  runScript
} from '../helpers/run-script.mjs';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);

/** Parent-process values that must never reach a child. */
const PARENT_VALUES = Object.freeze({
  AWS_ACCESS_KEY_ID: 'dummy-access-key-id-not-real',
  AWS_SECRET_ACCESS_KEY: 'dummy-secret-not-real',
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/dummy/credentials',
  S3_STATIC_HOST_BUCKET: 'parent-bucket-must-not-be-used'
});

const ALLOWED_AWS_NAMES = [
  'AWS_REGION',
  'AWS_CONFIG_FILE',
  'AWS_SHARED_CREDENTIALS_FILE',
  'AWS_EC2_METADATA_DISABLED'
];

describe('run-script security', () => {
  let sandbox;
  const saved = new Map();

  beforeEach(() => {
    // Save each parent variable, then set the dummy value (Requirement 3.7)
    for (const [name, value] of Object.entries(PARENT_VALUES)) {
      saved.set(name, Object.hasOwn(process.env, name) ? process.env[name] : undefined);
      process.env[name] = value;
    }
    sandbox = createSandbox();
  });

  afterEach(() => {
    removeSandbox(sandbox);
    for (const [name, value] of saved) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    saved.clear();
  });

  it('does not pass the parent credentials or bucket to the script, and syncs to the fake bucket', () => {
    const result = runScript(sandbox, '04-consolidate-and-deploy.sh', {});

    expect(result.status).toBe(0);
    const awsCalls = callsOf(result.calls, 'aws');
    expect(awsCalls).toEqual(expectedCalls('04-consolidate-and-deploy.sh'));
    const sync = awsCalls.find((call) => call.args[0] === 's3' && call.args[1] === 'sync');
    expect(sync.args).toContain(`s3://${FAKE.S3_STATIC_HOST_BUCKET}/${FAKE.STAGE_ID}/public/`);
    expect(sync.args).toContain('--delete');
    expect(JSON.stringify(result.calls)).not.toContain(PARENT_VALUES.S3_STATIC_HOST_BUCKET);

    // The child environment holds none of the parent values and only the allowed AWS names
    const childEnv = execFileSync('bash', ['-c', 'env'], {
      env: buildEnv(sandbox, {}),
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 10000
    });
    for (const value of Object.values(PARENT_VALUES)) {
      expect(childEnv).not.toContain(value);
    }
    expect(childEnv).toContain('AWS_EC2_METADATA_DISABLED=true');
    const awsNames = childEnv
      .split('\n')
      .map((line) => line.split('=')[0])
      .filter((name) => name.startsWith('AWS_'));
    expect(awsNames.sort()).toEqual([...ALLOWED_AWS_NAMES].sort());
  }, 120000);

  it('resolves aws, pandoc, and node to the stub directory, which comes first on PATH', () => {
    const env = buildEnv(sandbox, {});
    const output = execFileSync(
      'bash',
      ['-c', 'command -v aws; command -v pandoc; command -v node'],
      { env, encoding: 'utf8', stdio: 'pipe', timeout: 10000 }
    );
    const lines = output.trim().split('\n');

    expect(path.basename(sandbox.stubDir)).toBe('stub');
    expect(lines).toEqual(['aws', 'pandoc', 'node'].map((name) => path.join(sandbox.stubDir, name)));
    expect(env.PATH.split(':')[0]).toBe(sandbox.stubDir);
    expect(env.PATH).not.toContain('/usr/local/bin');
  }, 120000);

  it('rejects variable names outside the allowlist', () => {
    expect(() => buildEnv(sandbox, { AWS_PROFILE: 'real' })).toThrow('run-script: variable not allowed: AWS_PROFILE');
    expect(() => buildEnv(sandbox, { AWS_ACCESS_KEY_ID: 'real' })).toThrow('run-script: variable not allowed: AWS_ACCESS_KEY_ID');
    expect(() => buildEnv(sandbox, { HOME: '/root' })).toThrow('run-script: variable not allowed: HOME');
    expect(() => buildEnv(sandbox, { PATH: '/usr/bin' })).toThrow('run-script: variable not allowed: PATH');
  });

  it('keeps the stub log location out of the caller\'s hands', () => {
    const env = buildEnv(sandbox, { STUB_LOG: '/tmp/elsewhere.log' });

    expect(env.STUB_LOG).toBe(sandbox.stubLog);
  });

  it('has no other file in the package that reads .env or names the endpoint, key, or pipeline variables', () => {
    const names = ['TEST_MCP_API_KEY', 'MCP_ENDPOINT', 'CLOUDFRONT_DOMAIN', 'PIPELINE_ARN'];
    const envFilePattern = /dotenv|['"`][^'"`\n]*\.env['"`]/i;
    const offenders = [];

    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.name === 'node_modules' || entry.isSymbolicLink()) {
          continue;
        }
        if (entry.isDirectory()) {
          walk(full);
        } else if (full !== THIS_FILE && /\.(mjs|js|json)$/.test(entry.name) && entry.name !== 'package-lock.json') {
          const text = fs.readFileSync(full, 'utf8');
          if (envFilePattern.test(text) || names.some((name) => text.includes(name))) {
            offenders.push(path.relative(PACKAGE_DIR, full));
          }
        }
      }
    };
    walk(PACKAGE_DIR);

    expect(offenders).toEqual([]);
  });
});
