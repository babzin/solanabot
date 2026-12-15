# Security and implementation status

## Current operating mode

This repository is being maintained as a **read-only monitoring and paper-simulation project**. Live transaction paths are intentionally disabled in the application code:

- Live buy and sell execution returns a disabled response.
- Live position exit endpoints return HTTP 410.
- Live wallet withdrawals are disabled.
- Admin fee transfers and sweeps are disabled.
- Public tunnelling is disabled by default.
- Cross-origin browser access is disabled by default.

These controls are defensive safeguards, not a substitute for reviewing the deployment environment. Do not connect a funded wallet or expose the service publicly while the remaining security work is incomplete.

## Required secrets

Set ADMIN_SECRET_KEY to a unique secret of at least 32 characters before using the admin API. If it is absent, the admin API fails closed.

Set ENCRYPTION_MASTER_KEY to exactly 64 hexadecimal characters before using wallet-encryption functions. There is no source-code fallback key. Losing or changing an encryption key can make previously encrypted wallet material unrecoverable; plan key storage and rotation before enabling any wallet features.

Never commit .env files, wallet keys, API tokens, or populated runtime state.

## Data-quality rules

A security check must not invent holder counts, bundle percentages, sniper metrics, developer balances, or holder addresses. Metrics are only included when returned by the upstream source. Missing holder-distribution data fails the concentration check. The direct-RPC fallback checks mint authorities only; it cannot verify liquidity lock/burn status and therefore never returns an approved result.

The 24-hour statistics endpoint returns null for unavailable performance metrics when there are no signals, rather than displaying sample win rates or a fabricated best token.

## Remaining work before any public deployment

- Review and remove previously tracked runtime JSON and local executable artifacts after preserving any required data. Adding ignore rules does not remove files already tracked by Git.
- Review historical repository commits for accidentally published secrets or personal data; rotate any exposed credentials. Removing a file in a new commit does not erase it from Git history.
- Implement proper authentication and authorization for all state-changing paper-simulation endpoints and Telegram administrative actions.
- Review all Telegram command copy and UI controls so they accurately describe the disabled transaction features.
- Review database access controls, Prisma schema constraints, rate limits, request validation, logging, and deployment network policy.
- Add unit and integration tests for the monitoring pipeline, security result classification, and paper ledger calculations.
- Confirm third-party API data freshness and source provenance.

## CI

GitHub Actions runs npm ci, Prisma client generation, and the TypeScript build with read-only repository permissions. A successful build is not a security certification and does not prove external integrations work.
