---
inclusion: fileMatch
fileMatchPattern: ['**/tests/**', '**/*.test.{js,mjs,cjs}', '**/*.jest.{js,mjs}', '**/jest.config.js', '**/package.json', '**/test_*.py']
---

# Test Execution Monitoring and Loop Prevention

Detailed patterns for the rules in `test-execution-core.md`. These prevent infinite test loops and runaway test processes.

## Rules for tests that spawn child processes

1. **Never run the suite from inside a test.** A test matched by the Jest config that runs `npm test` runs itself again, without end.
2. **Invoke Jest directly on one file.**

   ```javascript
   import { execFileSync } from 'child_process';

   // ✅ CORRECT - runs Jest on one specific file
   execFileSync('node', [
     '--experimental-vm-modules',
     './node_modules/jest/bin/jest.js',
     'tests/unit/example.test.js'
   ], { cwd: packageRoot, encoding: 'utf8', stdio: 'pipe', timeout: 30000 });

   // ❌ WRONG - runs the full suite, including this file
   execFileSync('npm', ['test', '--', 'tests/unit/example.test.js']);
   ```

3. **Exclude runner tests from the default suite** if a test must execute other tests: give it a name the Jest config does not match, put it in an excluded directory, or add it to `testPathIgnorePatterns`.
4. **Set timeouts.** Unit tests 5 seconds, integration tests 30 seconds, property tests 60 seconds, tests that spawn child processes 120 seconds at most.

   ```javascript
   it('runs the verifier on a fixture', async () => {
     // ...
   }, 120000);
   ```

5. **Limit property test iterations** for tests that spawn child processes to 10 or fewer (`{ numRuns: 3 }`). Never use the default of 100 for them.

When a test needs to count tests rather than run them, parse the file instead:

```javascript
const content = fs.readFileSync(testFile, 'utf8');
const count = (content.match(/\b(it|test)\(/g) || []).length;
```

## Detecting and stopping a loop

Symptoms: the Jest process count keeps doubling, many `node` processes use high CPU, `/tmp` fills up, or the run never finishes.

```bash
# Check before running
ps aux | grep -E "jest" | grep -v grep

# Stop runaway processes
pkill -9 -f "jest"
pkill -9 -f "node.*test"

# Confirm they are gone, then clean up
ps aux | grep -E "jest|node.*test" | grep -v grep
rm -rf /tmp/jest_*
```

## Test isolation

Restore global state, mocks, and the file system after each test.

```javascript
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

describe('tests that modify globals and files', () => {
  let originalEnv;
  let tempDir;

  beforeEach(() => {
    originalEnv = { ...process.env };
    tempDir = mkdtempSync(join(tmpdir(), 'test-'));
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
```

- Mock network calls and AWS SDK clients. Unit tests make no real requests.
- Use unique file names, ports, and IDs when tests could run in parallel. Set `maxWorkers: 1` in a package's Jest config only if its tests share a resource that cannot be isolated.
- Keep test data small and representative. Do not commit real credentials or PII; read test values from environment variables with harmless defaults.

## Property-based tests

Log the seed so failures can be reproduced, and stop on the first failure.

```javascript
fc.assert(
  fc.property(fc.integer(), (value) => {
    // ...
  }),
  {
    numRuns: 100,
    seed: process.env.FC_SEED ? parseInt(process.env.FC_SEED, 10) : Date.now(),
    endOnFailure: true,
    verbose: true
  }
);
```

Reproduce a failure from the package directory:

```bash
FC_SEED=1234567890 node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/property/my.property.test.js
```

## Resource limits

Before a long run, check free disk space (`df -h`) and wrap the command in `timeout`. For a memory-heavy package, run Jest with `node --max-old-space-size=2048`.

## Pipeline runs

The buildspecs run `npm run lint` and `NODE_ENV=test npm test` in each package. Tests must pass there without network access to external services. Pipeline timeouts and CodeBuild settings belong to the Atlantis pipeline stack and are not changed in this repository.

## Pre-commit checklist for tests that spawn child processes

- [ ] Does not run `npm test` or another npm test script
- [ ] Runs the Jest binary on a specific file
- [ ] Has a timeout of 120 seconds or less
- [ ] Property test uses 10 or fewer runs
- [ ] Is excluded from the default suite if it executes other tests
- [ ] Ran locally to completion in under 2 minutes, with a stable process count
