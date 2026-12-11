// Feature: post-deployment-static-generation, Property 1: Stack name derivation is deterministic
// Validates: Requirements 2.1
// 0-0-8-revive-postdeploy-tests: runs the real 01-export-api-spec.sh with stub aws and pandoc
// commands (Requirements 3.6, 4.1, 4.7, 4.8). The old suite tested a copy of the logic.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  FAKE,
  FIXTURES_DIR,
  callsOf,
  createSandbox,
  expectedCalls,
  removeSandbox,
  runScript,
  withSandbox
} from '../helpers/run-script.mjs';
import { spawningOptions } from '../helpers/property-support.mjs';

const SCRIPT = '01-export-api-spec.sh';
const ENV_FILE = 'build/staging/api-spec/env.sh';

const prefixArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);
const projectIdArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}[a-z0-9]$/);
const stageIdArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);

/**
 * Run script 01 in a fresh sandbox and collect what a test needs.
 *
 * @param {Object.<string,string>} variables - PREFIX, PROJECT_ID, STAGE_ID
 * @returns {{result: Object, envFile: string, openapi: string}} Result and the files 01 wrote
 */
function runExport(variables) {
  return withSandbox({}, (sandbox) => {
    const result = runScript(sandbox, SCRIPT, variables);
    const read = (relative) => fs.readFileSync(path.join(sandbox.repoDir, relative), 'utf8');
    return {
      result,
      envFile: result.status === 0 ? read(ENV_FILE) : null,
      openapi: result.status === 0 ? read('build/staging/api-spec/openapi.json') : null
    };
  });
}

describe('Property 1: Stack name derivation is deterministic', () => {
  it('should always produce ${PREFIX}-${PROJECT_ID}-${STAGE_ID}-application', () => {
    const fixture = fs.readFileSync(path.join(FIXTURES_DIR, 'openapi-sample.json'), 'utf8');
    fc.assert(
      fc.property(prefixArb, projectIdArb, stageIdArb, (prefix, projectId, stageId) => {
        const variables = { PREFIX: prefix, PROJECT_ID: projectId, STAGE_ID: stageId };
        const { result, envFile, openapi } = runExport(variables);

        expect(result.status).toBe(0);
        // The stub log proves the stub, not the real CLI, answered, with the derived name
        const awsCalls = callsOf(result.calls, 'aws');
        expect(awsCalls).toEqual(expectedCalls(SCRIPT, variables));
        const stackName = `${prefix}-${projectId}-${stageId}-application`;
        expect(awsCalls[0].args).toContain(stackName);
        expect(awsCalls[1].args).toContain(stackName);
        expect(envFile).toBe(
          `export REST_API_ID="${FAKE.STUB_REST_API_ID}"\nexport API_STAGE_NAME="${FAKE.STUB_API_STAGE_NAME}"\n`
        );
        expect(openapi).toBe(fixture);
      }),
      spawningOptions(10)
    );
  }, 120000);

  it('should be deterministic across repeated calls and differ for different inputs', () => {
    fc.assert(
      fc.property(prefixArb, projectIdArb, stageIdArb, (prefix, projectId, stageId) => {
        const variables = { PREFIX: prefix, PROJECT_ID: projectId, STAGE_ID: stageId };
        const first = runExport(variables);
        const second = runExport(variables);

        expect(second.result.calls).toEqual(first.result.calls);
        expect(second.envFile).toBe(first.envFile);

        // A different stage gives a different stack name in the calls
        const other = runExport({ ...variables, STAGE_ID: `${stageId}x` });
        expect(other.result.calls[0].args).not.toEqual(first.result.calls[0].args);
      }),
      spawningOptions(5)
    );
  }, 120000);

  it('should fail with an error on stderr and make no aws call when PREFIX is missing', () => {
    const sandbox = createSandbox();
    try {
      const result = runScript(sandbox, SCRIPT, { PREFIX: null });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('[01-export-api-spec] ERROR: PREFIX environment variable is not set');
      expect(result.calls).toEqual([]);
    } finally {
      removeSandbox(sandbox);
    }
  }, 120000);
});
