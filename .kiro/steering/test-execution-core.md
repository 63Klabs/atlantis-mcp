---
inclusion: always
---

# Test Execution - Core Rules

- All tests use Jest. Each package under `application-infrastructure/src/lambda/*`, `application-infrastructure/src/static`, and `application-infrastructure/tests/*` has its own `package.json`; run `npm test` from that package's directory.
- Never run `npm test` or another npm test script from inside a test file. A test that must run other tests invokes `node --experimental-vm-modules ./node_modules/jest/bin/jest.js <file>` on a specific file, with a timeout of 120 seconds or less.
- Wrap long local runs in `timeout` (for example `timeout 600s npm test`). If the number of Jest processes keeps growing, stop them with `pkill -f jest`.
- Detailed patterns are in `test-execution-monitoring.md`, which loads when a test file is open.
