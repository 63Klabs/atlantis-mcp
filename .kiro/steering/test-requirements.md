---
inclusion: auto
name: test-requirements
description: Test requirements for this repository - all tests must pass before deployment, how to run each package's Jest suite, handling pre-existing failures, test categories (unit, property, integration, post-deploy), and coverage goals. Use when writing or changing code that needs tests, adding or fixing tests, or when a test fails locally or in the pipeline.
---

# Test Requirements

## Core principle

**All tests must pass before code is deployed.** The buildspecs run `npm run lint` and `NODE_ENV=test npm test` in every package during the pipeline build. A failing test blocks the deployment.

How to run tests safely, avoid loops, and isolate tests is covered in `test-execution-core.md` and `test-execution-monitoring.md`.

## Before committing

1. Run `npm run lint` and `npm test` in every package you changed. Packages are the directories with a `package.json` under `application-infrastructure/src/lambda/`, `application-infrastructure/src/static/`, and `application-infrastructure/tests/`.
2. Confirm the exit code is 0 and Jest reports no failed suites or tests.
3. If a test fails, do not commit. Find the root cause and fix the code or the test, then rerun the package's suite.
4. For changes to Python build scripts, run their tests in `application-infrastructure/build-scripts/` (`test_*.py`).

## Pre-existing failures

If a failure is not caused by your change:

1. Confirm it fails without your change (`git stash`, run the suite, `git stash pop`).
2. Record it and open a separate issue or task to fix it.
3. Do not commit code that introduces new failures.

## Test categories

All tests use Jest. Follow the file naming already used in the package.

| Category | Location | Notes |
|----------|----------|-------|
| Unit | `tests/unit/` | Test functions in isolation. Mock AWS SDK clients and network calls. Fast and deterministic. |
| Property | `tests/property/` (`*.property.test.js`) | Use fast-check for universal properties. Default 100 runs; 10 or fewer if the test spawns child processes. |
| Integration | `tests/integration/` | Test interactions between modules with mocked AWS services. Clean up afterward. |
| Post-deploy | `application-infrastructure/tests/postdeploy*/` | Run by `buildspec-postdeploy.yml` against a deployed stage. Must be idempotent and never change production data. |

## Writing tests

1. Keep each test independent of execution order and shared state.
2. Restore mocks, timers, and environment variables in `afterEach`.
3. Use descriptive test names that state the behavior.
4. Test failure cases, not only the happy path.
5. Use property-based tests for core logic and validation.
6. To test private classes or methods, use the TestHarness pattern in `test-harness-for-private-classes-and-methods.md`.

```javascript
import { describe, it, expect, jest, afterEach } from '@jest/globals';

describe('generateIdHash', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the same hash for the same input', () => {
    const conn = { host: 'example.com', path: '/api' };
    expect(generateIdHash(conn)).toBe(generateIdHash(conn));
  });
});
```

## Maintaining tests

- Run a package's tests before and after a change.
- Update tests when behavior changes, and delete tests for removed code.
- Every bug fix includes a test that fails without the fix.
- Fix flaky tests instead of retrying or skipping them. Do not disable a failing test to unblock a deployment.

## Coverage goals

- Unit tests cover more than 80% of core logic.
- Core algorithms and input validation have property tests.
- Module interactions have integration tests.
- Boundary conditions and error cases are tested.
