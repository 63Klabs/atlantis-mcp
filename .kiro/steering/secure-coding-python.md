---
inclusion: fileMatch
fileMatchPattern: '**/*.py'
---

# Secure Coding - Python

Python-specific patterns for the rules in `secure-coding-core.md`.

## Shell command execution

Always use `subprocess.run` with an argument list and `shell=False` (the default).

```python
# ❌ DANGEROUS - Shell injection vulnerability
subprocess.run(f"node --check {file_path}", shell=True)
```

```python
import subprocess
from typing import Tuple

def safe_execute(command: str, args: list[str], timeout: int = 30) -> Tuple[str, str]:
    """
    Safely execute a command with arguments

    Args:
        command: Command to execute (e.g., 'node', 'git')
        args: Command arguments as list
        timeout: Timeout in seconds

    Returns:
        Tuple of (stdout, stderr)

    Raises:
        subprocess.TimeoutExpired: If command exceeds timeout
        subprocess.CalledProcessError: If command returns non-zero exit code
    """
    # >! Use subprocess.run with shell=False to prevent shell injection
    # >! Arguments passed as list are not interpreted by shell
    result = subprocess.run(
        [command] + args,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=True
    )
    return result.stdout, result.stderr
```

## Credentials

Retrieve secrets at runtime and cache them. Never hardcode them.

```python
import boto3
import json
from functools import lru_cache

ssm_client = boto3.client('ssm')
secrets_client = boto3.client('secretsmanager')

@lru_cache(maxsize=128)
def get_parameter(name: str, decrypt: bool = True) -> str:
    """Retrieve a parameter from SSM Parameter Store with caching."""
    # >! Retrieve credentials from SSM at runtime
    response = ssm_client.get_parameter(Name=name, WithDecryption=decrypt)
    return response['Parameter']['Value']

@lru_cache(maxsize=128)
def get_secret(secret_name: str) -> dict:
    """Retrieve a secret from AWS Secrets Manager with caching."""
    # >! Retrieve credentials from Secrets Manager at runtime
    response = secrets_client.get_secret_value(SecretId=secret_name)
    return json.loads(response['SecretString'])
```

## Security testing with Hypothesis

```python
import re
import subprocess
import pytest
from hypothesis import given, strategies as st

def validate_username(username: str) -> str:
    """Validate username format"""
    if not re.match(r'^[a-zA-Z0-9_-]+$', username):
        raise ValueError('Invalid username format')
    return username

class TestInputValidation:
    def test_sql_injection_attempt(self):
        with pytest.raises(ValueError):
            validate_username("admin'; DROP TABLE users--")

    @given(st.text(min_size=1).filter(lambda s: not re.match(r'^[a-zA-Z0-9_-]+$', s)))
    def test_invalid_usernames_rejected(self, username):
        """Property test: Invalid usernames should be rejected"""
        with pytest.raises(ValueError):
            validate_username(username)

class TestShellInjectionPrevention:
    @given(st.text(min_size=1, max_size=100))
    def test_arbitrary_input_is_passed_literally(self, random_input):
        """Property test: arguments reach the program unchanged, never through a shell"""
        result = subprocess.run(
            ['python3', '-c', 'import sys; print(sys.argv[1], end="")', random_input],
            shell=False, capture_output=True, text=True, timeout=5
        )
        assert result.stdout == random_input
```
