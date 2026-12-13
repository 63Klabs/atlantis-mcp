# Testing

This guide covers where each test runs, what stops the pipeline, and how to write and debug tests for the 63Klabs Atlantis MCP Server.

Every package has its own `package.json`, lockfile, Jest config, and pipeline step. Nothing runs from `application-infrastructure/src/`: change into the package you are working on, install, and run its tests there.

## Where each test runs

There are 12 packages and one Python test directory. Every one is linted, tested, and audited in a pipeline stage, and Dependabot watches all 12.

| Package (under `application-infrastructure/`) | Stage and step | Install in the pipeline | Lint | Audit lines |
|-----------------------------------------------|----------------|--------------------------|------|-------------|
| `src/lambda/auth-function`, `cleanup-function`, `doc-indexer`, `read-function`, `s3-vectors-provisioner` | Build, Function loop (one pass per directory) | `npm install --include=dev` | `npm run lint` | production, all-scope |
| `src/lambda/layers/doc-ai-common`, `search-common`, `tier-common` | Build, Layer loop | `npm ci --include=dev` | `npm run lint` | production, all-scope |
| `tests/repo-checks` (skill format and the guard test) | Build, before the Lambda loops | `npm ci --include=dev --ignore-scripts` | `npm run lint` | all-scope |
| `build-scripts/` (Python) | Build, before the Lambda loops | none (standard library) | none | none |
| `src/static` | PostDeploy, first block | `npm ci --include=dev --ignore-scripts` | `npm run lint` | production, all-scope |
| `tests/postdeploy-verify` | PostDeploy, second block | `npm ci --include=dev --ignore-scripts` | `npm run lint` (also lints `postdeploy-scripts/*.js`) | all-scope |
| `tests/postdeploy` | PostDeploy, third block | `npm ci --include=dev --ignore-scripts` | `npm run lint` | all-scope |

The Build stage runs from `buildspec.yml` and the PostDeploy stage from `buildspec-postdeploy.yml`, both in `application-infrastructure/`. The Lambda loops delete each package's `tests/` directory after its tests pass, which is why the repo checks run before them.

### Run a package locally

Each package pins Node.js 24 in its `.nvmrc`. In the package directory:

```bash
cd application-infrastructure/src/lambda/read-function
npm ci --include=dev
npm run lint
NODE_ENV=test npm test
```

The other packages work the same way. Install the test packages with `--ignore-scripts`, as the pipeline does:

```bash
cd application-infrastructure/tests/repo-checks
npm ci --include=dev --ignore-scripts
npm run lint
NODE_ENV=test npm test
```

`tests/postdeploy` runs the post-deploy shell scripts against stubs and is Linux only: `03-generate-markdown-docs.sh` uses GNU `sed` and `grep -P`. The Python tests need only `python3` and `git` on `PATH`:

```bash
# From the repository root
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s application-infrastructure/build-scripts -p 'test_*.py'
```

### Run one file or a pattern

Call the Jest binary in the package directory, not `npm test`. The `test` script of every package passes `--experimental-vm-modules`, and so must a direct call:

```bash
cd application-infrastructure/src/lambda/read-function
NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/utils/naming-validation.test.js
NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/property/
NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js --coverage
```

Put `timeout 300s` in front of a long run, and check for stray processes before and after:

```bash
ps aux | grep -E "jest|node.*test" | grep -v grep
```

## How the pipeline gates

CodeBuild fails a phase when a list item exits with a non-zero status. A multi-line list item, such as the Function loop and the Layer loop in `buildspec.yml`, is judged by its last command only. Inside those loops a command stops the build only through its own `|| exit 1`.

| Check | Gates the build | Only warns |
|-------|-----------------|------------|
| `npm run lint` (`--max-warnings 0`) | yes | |
| `NODE_ENV=test npm test` | yes | |
| `npm audit --omit=dev --audit-level=high` (production scope) | yes | |
| `npm audit --include=dev --audit-level=critical` (all scopes) | yes | |
| `npm audit --include=dev --audit-level=high` (all scopes) | | yes, prints `WARN: npm audit (all scopes) …` |
| Python `unittest` | yes | |

`npm audit fix --force --omit=dev` runs before the production audit in the loops and the static site block. It does not gate.

## Audit policy

- **Production scope** (`--omit=dev`) fails at `high`. It covers what is deployed. It has nothing to check in a package with no production dependencies.
- **All scopes** (`--include=dev`) fails at `critical` and warns at `high`. Dev tools run in CodeBuild with the pipeline role's credentials, so a critical advisory in one blocks the build. The flag is required: both CodeBuild projects set `NODE_ENV=production`, and `npm audit` then skips dev dependencies unless told otherwise.
- A `WARN` line is not a failure. The same advisories show as Dependabot alerts on the default branch on GitHub.
- A critical advisory with no fixed release is handled with an `overrides` entry, as in [Dev-tool overrides](release-process.md#dev-tool-overrides), because `npm audit` has no way to dismiss one.

## Writing new tests

- **Framework and names.** Write new tests as Jest `*.jest.mjs` files that import from `@jest/globals`. Existing `*.test.js` files stay as they are. Lambda packages and `tests/repo-checks` discover both patterns.
- **Place and mirror.** Put a test in the package it covers, in `unit/`, `property/`, or `integration/`, and mirror the source module (`utils/naming-rules.js` is tested by `tests/unit/utils/naming-validation.test.js`).
- **Mock at the boundary.** Mock the AWS SDK client, `fetch`, the clock, and the logger. Do not mock the function under test, and do not assert on a value your own mock returned: such a test passes whatever the code does.
- **Isolate.** Reset mocks in `beforeEach` and restore mocks and globals in `afterEach`. Do not depend on test order, and clean up timers, connections, and temporary files.
- **Timeouts.** Unit tests 5 seconds, integration tests 30, property tests 60, and tests that start a process 120.
- **Property tests.** Use `fast-check` with at least 100 runs. A property that starts a process runs 3 to 10 times.
- **Never run a test runner from a test.** No test calls `npm test` or starts Jest. A test that must run another test calls the Jest binary directly on one file, with a timeout, and is kept out of the default pattern.
- **No network.** Tests do not call the network. Use `aws-sdk-client-mock` or a stub.

```javascript
import { describe, it, expect, jest, afterEach } from '@jest/globals';

describe('example', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the value the code computes from its input', () => {
    expect(2 + 2).toBe(4);
  });
});
```

### Property tests

```javascript
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';

describe('naming validation properties', () => {
  it('never throws on arbitrary string input', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 200 }), (name) => {
        expect(() => String(name).trim()).not.toThrow();
      }),
      { numRuns: 100 }
    );
  });
});
```

### Mocking AWS services

The project uses [aws-sdk-client-mock](https://github.com/m-radzikowski/aws-sdk-client-mock) for AWS SDK v3 clients.

```javascript
const { mockClient } = require('aws-sdk-client-mock');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');

const s3Mock = mockClient(S3Client);

beforeEach(() => {
  s3Mock.reset();
});

test('gets an object from S3', async () => {
  s3Mock.on(GetObjectCommand).resolves({ Body: 'test content' });
  // Call the code under test here
});
```

`DynamoDBDocumentClient` with `GetCommand` and `SSMClient` with `GetParameterCommand` follow the same pattern. The Read function's DAOs call the S3 client that `@63klabs/cache-data` exposes as `AWS.s3.client`, so their tests replace `send` on that client instead:

```javascript
const mockS3Send = jest.fn();

jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    AWS: { s3: { client: { send: (...args) => mockS3Send(...args) } } }
  }
}));
```

A new DAO test that replaces `send` on `AWS.s3.client` must also spy on `S3Common.getBucketAccessTags`. The DAOs call `S3Common.checkBucketAccess` before they list or read a bucket, and that check sends a `GetBucketTaggingCommand` through the same client. Without the spy, the first mocked reply goes to the tag read instead of the DAO call, the tag read finds no `atlantis-mcp:Allow=true` tag, and every bucket is denied. Add this to the top-level `describe`:

```javascript
const S3Common = require('../../../models/s3-common');

// >! The bucket tag read is replaced so the existing S3 reply order stays unchanged;
// >! every bucket is allowed and has no IndexPriority tag.
beforeEach(() => {
  jest.spyOn(S3Common, 'getBucketAccessTags').mockResolvedValue({ 'atlantis-mcp:Allow': 'true' });
});
afterEach(() => {
  jest.restoreAllMocks();
});
```

### Mocking getter properties

Some classes use getters that return a new object on each access, such as `AWS.dynamo`. You cannot mock a method on the returned object. Spy on the getter:

```javascript
const mockGet = jest.fn().mockResolvedValue({ Item: { id: '123' } });

jest.spyOn(AWS, 'dynamo', 'get').mockReturnValue({
  client: {},
  get: mockGet,
  put: jest.fn(),
  scan: jest.fn(),
  delete: jest.fn(),
  update: jest.fn(),
  sdk: {}
});

afterEach(() => {
  jest.restoreAllMocks();
});
```

### Prototype pollution guard

When you look up a value in a plain object with a dynamic key, guard against inherited properties:

```javascript
// Safe lookup: does not match "constructor", "toString", and so on
const rules = Object.hasOwn(rulesMap, key) ? rulesMap[key] : undefined;
```

This stops a `TypeError` when `fast-check` generates `"constructor"` or `"__proto__"`.

## The guard test

`application-infrastructure/tests/repo-checks/pipeline-guard.jest.mjs` keeps this page true. It reads files only: both buildspecs, `.github/dependabot.yml`, and each package's `package.json` and `jest.config.js`. It fails with a line of the form `<path>: <rule> <text> (see docs/developer/testing.md)`, and one run lists every problem.

| Rule | What it enforces |
|------|------------------|
| G1 | Every directory with a `package.json` is in the single Dependabot `npm` block, and every listed directory has one |
| G2 | Each package runs where the pipeline puts it, matched by its exact `cd` line or by the loop that visits it; the Python tests and then the repo checks come before `write_release_version.py` and the Function loop |
| G3 | Every `*.test.js`, `*.test.mjs`, `*.jest.mjs`, and `*.jest.js` file is inside a package, matches its `testMatch`, and is not in `testPathIgnorePatterns`, or is in the manual list |
| G4 | Lambda packages and `tests/repo-checks` discover both `*.test.js` and `*.jest.mjs`, and their `test` script passes `--experimental-vm-modules` |
| G5 | Gating lines in a multi-line entry end with `\|\| exit 1`; the only other audit fallback is the all-scope `high` warning; every all-scope audit has `--include=dev`; every command entry is a string |
| G6 | No `describe.skip`, `it.skip`, `test.skip`, `xit`, or `xdescribe` call outside the manual list |
| G7 | Every `requirements*.txt` has a `pip` block in Dependabot |
| G8 | The test packages install with `npm ci --include=dev --ignore-scripts` |
| G9 | Each manual-list entry exists and names its command and its trigger |

### Add a package

1. Add its directory to the `directories` list of the `npm` block in `.github/dependabot.yml`.
2. Add a block to a buildspec: a Lambda function or layer under `src/lambda/` is picked up by the loops; any other package needs its own `cd` block with install, `npm run lint`, `NODE_ENV=test npm test`, and the two all-scope audit lines.
3. Give it a `jest.config.js` with a literal `testMatch` array that covers the test files.

### Add a test that no stage runs

Add an entry to `MANUAL_TESTS` in the guard test with its `path`, the `command` that runs it, and the `trigger` that says when to run it. Add it to the list below too.

## Manual checks

The `doc-ai-common` smoke test, `application-infrastructure/src/lambda/layers/doc-ai-common/smoke/doc-ai-smoke.jest.js`, writes to S3 Vectors and calls Bedrock, so no pipeline stage runs it. The owner runs it against a deployed test stack, after a change to `doc-ai-common`'s embedding or vector-store code or to its `@aws-sdk/client-s3vectors` version. From the layer directory, with the operator variables in [DEPLOYMENT.md](../../DEPLOYMENT.md) set:

```bash
DOC_AI_SMOKE_TEST=1 npx jest --runInBand --testMatch "**/smoke/**/*.jest.js"
```

## Debugging failing tests

### Run one test with verbose output

```bash
cd application-infrastructure/src/lambda/read-function
NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js tests/unit/utils/naming-validation.test.js --verbose
```

### Reproduce a property test failure

A failing `fast-check` property prints its seed and the failing path. Pass them back to `fc.assert` to replay the same run:

```javascript
fc.assert(property, { seed: 1234567890, path: '0:1', numRuns: 100 });
```

`tests/postdeploy` also reads the `FC_SEED` environment variable in `helpers/property-support.mjs`:

```bash
cd application-infrastructure/tests/postdeploy
FC_SEED=1234567890 NODE_ENV=test node --experimental-vm-modules ./node_modules/jest/bin/jest.js property/
```

### Check for runaway processes

If a run hangs or seems to loop:

```bash
# List test processes, and leave other people's alone
ps aux | grep -E "(jest|node.*test)" | grep -v grep

# Stop the ones this run started
pkill -f "jest"
```

## Related documentation

- [Release process](release-process.md)
- [Code style](code-style.md)
- [Post-deploy verification](post-deploy-verification.md)
- [Jest documentation](https://jestjs.io/)
- [fast-check documentation](https://github.com/dubzzz/fast-check)
- [aws-sdk-client-mock documentation](https://github.com/m-radzikowski/aws-sdk-client-mock)
