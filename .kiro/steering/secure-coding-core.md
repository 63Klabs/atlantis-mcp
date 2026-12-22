---
inclusion: always
---

# Secure Coding - Core Rules

These rules apply to all code, scripts, and templates. Detailed patterns and examples are in `secure-coding-practices.md` (JavaScript and general), `secure-coding-python.md`, and `secure-coding-cicd.md` (buildspecs and shell scripts).

1. **No shell interpretation of input.** In Node.js use `execFile`/`execFileSync` with an argument array, never `exec`/`execSync`. In Python use `subprocess.run([...])` with `shell=False`. In shell scripts, quote every variable.
2. **Validate input at trust boundaries** (API requests, events, file paths, CLI arguments). Use allowlist patterns, not denylists. Resolve file paths and confirm they stay inside the allowed directory.
3. **No secrets in code, config, logs, or committed environment files.** Read them at runtime from SSM Parameter Store or Secrets Manager and cache them outside the handler.
4. **Never build queries, JSON, HTML, or URLs by string concatenation.** Use parameterized queries, `JSON.stringify`, escaping helpers, and the `URL` API.
5. **Avoid regex with nested quantifiers** such as `(a+)+` (ReDoS).
6. **Return sanitized errors to clients.** Log the full error server-side without sensitive values.
7. **Security comments.** Mark the reason for a security control with `// >!` in JavaScript and `# >!` in Python, YAML, and shell. In Markdown use a `> **Security Note**:` blockquote.
