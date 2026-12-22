---
inclusion: fileMatch
fileMatchPattern: ['**/buildspec*.yml', '**/*.sh']
---

# Secure Coding - Buildspecs and Shell Scripts

Patterns for the rules in `secure-coding-core.md` as they apply to CodeBuild buildspecs and shell scripts. The pipeline itself is managed by the Atlantis platform; do not create or edit CodeBuild projects or pipeline templates here.

## Buildspec

```yaml
version: 0.2

phases:
  install:
    commands:
      # >! Install exact locked versions
      - npm ci

  pre_build:
    commands:
      # >! Retrieve credentials from SSM, never hardcode
      - export API_KEY=$(aws ssm get-parameter --name /myapp/api/key --with-decryption --query 'Parameter.Value' --output text)

  post_build:
    commands:
      # >! Clean up sensitive data
      - unset API_KEY
      - rm -f .env .env.local

artifacts:
  exclude-paths:
    - '**/.env*'
```

## Shell scripts

```bash
#!/bin/bash
set -euo pipefail  # Exit on error, undefined variables, pipe failures

# >! Validate input before use
if [[ ! "${ENVIRONMENT}" =~ ^(test|beta|prod)$ ]]; then
  echo "Error: Invalid environment: ${ENVIRONMENT}"
  exit 1
fi

# >! Quote variables to prevent word splitting and globbing
aws s3 cp "${LOCAL_FILE}" "s3://${BUCKET_NAME}/${OBJECT_KEY}"
```

## Environment variables

Safe in environment variables: table names, bucket names, regions, feature flags, log levels, resource identifiers.

Never in environment variables: API keys, passwords, OAuth tokens, private keys. Pass the SSM parameter or secret name instead and resolve it at runtime.

## CI/CD checklist

- [ ] Dependencies installed from lock files (`npm ci`), no `latest` or `*` versions
- [ ] Credentials retrieved from SSM or Secrets Manager
- [ ] Inputs validated before use
- [ ] Sensitive values unset and temporary files removed after use
- [ ] Dependencies scanned (`npm audit`, `pip-audit`)
