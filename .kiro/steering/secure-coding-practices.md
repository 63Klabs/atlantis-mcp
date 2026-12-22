---
inclusion: auto
name: secure-coding-practices
description: Detailed secure coding patterns and examples for Node.js Lambda code - shell command execution, input and path validation, escaping, ReDoS, credential retrieval from SSM and Secrets Manager, Lambda error handling, and Jest/fast-check security tests. Use when writing or reviewing code that runs commands, handles user input or file paths, reads secrets, or tests security controls.
---

# Secure Coding Practices

Detailed patterns for the rules in `secure-coding-core.md`. Python patterns are in `secure-coding-python.md`; buildspec and shell script patterns are in `secure-coding-cicd.md`.

## Shell Command Execution

`exec` and `execSync` spawn a shell and interpret the whole command string, so a value such as `/tmp/test.js; rm -rf /` runs two commands. `execFile` runs the program directly and passes each argument literally.

```javascript
// ❌ DANGEROUS - Shell injection vulnerability
await execAsync(`node --check ${filePath}`);
```

```javascript
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/**
 * Safely execute a command with user-provided arguments
 *
 * @param {string} command - Command to execute (e.g., 'node', 'git')
 * @param {Array<string>} args - Command arguments
 * @returns {Promise<{stdout: string, stderr: string}>} Command output
 */
async function safeExecute(command, args) {
  try {
    // >! Use execFile to prevent shell interpretation
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: 30000,
      maxBuffer: 1024 * 1024
    });
    return { stdout, stderr };
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`Command not found: ${command}`);
    }
    throw error;
  }
}
```

### When you think you need a shell

- **Pipes**: run one `execFile` call and filter its output in JavaScript.
- **Wildcards**: list files with `readdir` and filter them.
- **Redirects**: write the captured `stdout` with `writeFile`.

### ESLint rule

```json
{
  "rules": {
    "no-restricted-imports": ["error", {
      "patterns": [{
        "group": ["child_process"],
        "importNames": ["exec", "execSync"],
        "message": "Use execFile or execFileSync instead of exec/execSync to prevent shell injection. See .kiro/steering/secure-coding-practices.md"
      }]
    }]
  }
}
```

## Input Validation

Prefer allowlisting (what IS allowed) over denylisting. Denylists miss characters, encodings, and context-specific attacks.

### File paths

```javascript
import { resolve, normalize, relative, isAbsolute } from 'path';
import { readFile } from 'fs/promises';

/**
 * Safely read a file from an allowed directory
 *
 * @param {string} userPath - User-provided file path
 * @param {string} allowedDir - Directory where files are allowed
 * @returns {Promise<string>} File contents
 * @throws {Error} If path is outside allowed directory
 */
async function readUserFile(userPath, allowedDir) {
  // >! Normalize and resolve paths to prevent directory traversal
  const resolvedAllowedDir = resolve(allowedDir);
  const resolvedPath = resolve(resolvedAllowedDir, normalize(userPath));

  // >! Check that resolved path is within allowed directory
  const relativePath = relative(resolvedAllowedDir, resolvedPath);
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
    throw new Error('Path is outside allowed directory');
  }

  return await readFile(resolvedPath, 'utf8');
}
```

### Strings and numbers

```javascript
/**
 * Validate that a string contains only allowed characters
 *
 * @param {string} input - User input to validate
 * @param {RegExp} allowedPattern - Pattern of allowed characters
 * @param {string} fieldName - Name of field for error messages
 * @returns {string} Validated input
 * @throws {Error} If input contains disallowed characters
 */
function validateString(input, allowedPattern, fieldName) {
  if (typeof input !== 'string') {
    throw new Error(`${fieldName} must be a string`);
  }
  if (!allowedPattern.test(input)) {
    throw new Error(`${fieldName} contains invalid characters`);
  }
  return input;
}

/**
 * Validate and parse a numeric input
 *
 * @param {*} input - User input to validate
 * @param {{min?: number, max?: number, integer?: boolean}} [options] - Validation options
 * @returns {number} Validated number
 * @throws {Error} If input is not a valid number or out of range
 */
function validateNumber(input, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const num = Number(input);
  if (Number.isNaN(num)) throw new Error('Input must be a valid number');
  if (integer && !Number.isInteger(num)) throw new Error('Input must be an integer');
  if (num < min || num > max) throw new Error(`Input must be between ${min} and ${max}`);
  return num;
}
```

### AWS resource names

| Resource | Pattern |
|----------|---------|
| S3 bucket | `/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/` and no `..` |
| DynamoDB table | `/^[a-zA-Z0-9_.-]{3,255}$/` |
| Lambda function | `/^[a-zA-Z0-9-_]{1,64}$/` |

## String Handling and Escaping

### Nested brackets

Simple regex such as `/\{([^}]+)\}/` stops at the first `}` and fails on `{Array<{id: string}>}`. Count bracket depth instead.

```javascript
/**
 * Parse a string with nested brackets by counting bracket depth
 *
 * @param {string} str - String to parse
 * @param {number} startPos - Position just after the opening bracket
 * @returns {{content: string, endPos: number}|null} Parsed content and end position, or null if unmatched
 */
function parseNestedBrackets(str, startPos) {
  let depth = 0;
  // >! Find closing bracket by counting bracket depth
  for (let i = startPos; i < str.length; i++) {
    const char = str[i];
    // >! Skip escaped characters
    if (char === '\\') { i++; continue; }
    if (char === '{') depth++;
    else if (char === '}') {
      if (depth === 0) return { content: str.substring(startPos, i), endPos: i };
      depth--;
    }
  }
  // >! Unmatched brackets - handle gracefully
  return null;
}
```

### Escaping by context

```javascript
// HTML
const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (str) => str.replace(/[&<>"']/g, (char) => escapeMap[char]);

// SQL: parameterized queries only
db.execute('SELECT * FROM users WHERE name = ?', [userName]);

// JSON: never build JSON strings by hand
const jsonStr = JSON.stringify({ name: userName });

// URLs: query values are encoded automatically
const url = new URL('/api/users', 'https://example.com');
url.searchParams.set('name', userInput);

// Paths: join, then check containment as shown in File paths
const safePath = join(baseDir, userInput);
```

### ReDoS

- Avoid nested quantifiers: `(a+)+`, `(a*)*`.
- Avoid alternation with overlapping branches: `(a|a)*`.
- Limit input length before matching, and test patterns with long inputs.

## Credentials

Retrieve secrets at runtime and cache them outside the handler so warm invocations reuse them.

```javascript
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';

const ssmClient = new SSMClient({});

let cachedApiKey = null;
let cacheExpiry = 0;

/**
 * Get API key with caching
 *
 * @returns {Promise<string>} API key
 */
async function getApiKey() {
  const now = Date.now();
  // >! Cache credentials for 5 minutes to reduce SSM API calls
  if (cachedApiKey && now < cacheExpiry) {
    return cachedApiKey;
  }
  const response = await ssmClient.send(new GetParameterCommand({
    Name: process.env.API_KEY_PARAMETER_NAME,
    WithDecryption: true
  }));
  cachedApiKey = response.Parameter.Value;
  cacheExpiry = now + (5 * 60 * 1000);
  return cachedApiKey;
}
```

For Secrets Manager use `GetSecretValueCommand` from `@aws-sdk/client-secrets-manager` the same way and `JSON.parse` the `SecretString`.

Grant only the read actions on the specific parameter or secret, plus `kms:Decrypt` on its key:

```json
{
  "Effect": "Allow",
  "Action": ["ssm:GetParameter", "ssm:GetParameters"],
  "Resource": ["arn:aws:ssm:us-east-1:123456789012:parameter/myapp/*"]
}
```

## Lambda Handlers

### Input validation

```javascript
export const handler = async (event) => {
  // >! Always validate Lambda event input
  if (!event.body) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Missing request body' }) };
  }

  let requestData;
  try {
    requestData = JSON.parse(event.body);
  } catch (error) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  // >! Validate type and format of required fields
  if (typeof requestData.userId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(requestData.userId)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid userId' }) };
  }

  // Process validated input
};
```

### Error handling

```javascript
export const handler = async (event) => {
  try {
    const result = await processRequest(event);
    return { statusCode: 200, body: JSON.stringify(result) };
  } catch (error) {
    // >! Log full error for debugging but return sanitized error to client
    console.error('Error processing request:', error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Internal server error', requestId: event.requestContext?.requestId })
    };
  }
};
```

### Environment variables

Validate required configuration variables at startup. Keep configuration (table names, bucket names, log level) in environment variables and secrets in SSM or Secrets Manager.

## Security Testing

Test both rejected and accepted inputs, use property-based tests for general cases, and test the real implementation of security-critical code rather than a mock.

```javascript
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

describe('Shell Injection Prevention', () => {
  it('passes shell metacharacters as a literal argument', async () => {
    const maliciousArg = 'test.js; rm -rf / | cat /etc/passwd $(whoami)';
    // >! execFile passes the argument literally, no shell interpretation
    const { stdout } = await execFileAsync('node', ['-e', 'process.stdout.write(process.argv[1])', '--', maliciousArg]);
    expect(stdout).toBe(maliciousArg);
  });

  it('Property: any argument reaches the program unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 100 }).filter((s) => !s.includes('\0')), async (arg) => {
        const { stdout } = await execFileAsync('node', ['-e', 'process.stdout.write(process.argv[1])', '--', arg]);
        return stdout === arg;
      }),
      { numRuns: 10 } // >! Limit runs for tests that spawn child processes
    );
  });
});

describe('Input Validation', () => {
  it('rejects injection attempts', () => {
    expect(() => validateString('user; DROP TABLE users', /^[a-zA-Z0-9_-]+$/, 'Username')).toThrow();
    expect(() => validateString('user<script>', /^[a-zA-Z0-9_-]+$/, 'Username')).toThrow();
    expect(validateString('valid_user-123', /^[a-zA-Z0-9_-]+$/, 'Username')).toBe('valid_user-123');
  });
});
```

Error messages under test must not reveal sensitive values or internal paths.
