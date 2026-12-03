# Security Policy

## Supported Versions

Security fixes are provided for the latest release on the `main` branch.

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use [GitHub Private Vulnerability Reporting](https://github.com/karolswdev/journey-studio/security/advisories/new) on this repository to report vulnerabilities privately.

Include as much of the following as you can:
- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a minimal proof of concept
- Any affected CLI commands, HTTP/WebSocket endpoints, or deployment modes (e.g., `journey-studio serve`)

## Security Boundaries to Know

- **Secrets in setups:** Values marked `secret` in setup `provides` must never be written to journey files, run records, screenshots, films, or WebSocket broadcasts.
- **Served (read-only) Studio:** `journey-studio serve` restricts mutations to session auth, review threads, and team management, and constrains browser navigation to the configured app origin (`stayOnTheApp`).
- **Access keys:** Keys are generated locally via `journey-studio people add` and should never be printed to server logs.
