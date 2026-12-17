# Security and implementation status

## Current operating mode

This repository is maintained as a read-only monitoring and alerting project. Paper trading and simulated portfolio features have been removed. Live transaction paths remain disabled:

- Live buy and sell execution is disabled.
- Live position exit endpoints return HTTP 410.
- Wallet withdrawals are disabled.
- Admin fee transfers and sweeps are disabled.
- Public tunnelling is disabled by default.
- Cross-origin browser access is disabled by default.

These safeguards do not replace a deployment security review. Do not connect a funded wallet or expose the service publicly while the remaining security work is incomplete.

## Required secrets

Set ADMIN_SECRET_KEY to a unique secret of at least 32 characters before using the admin API. If absent, the admin API fails closed.

Set ENCRYPTION_MASTER_KEY to exactly 64 hexadecimal characters before using wallet-encryption functions. There is no source-code fallback key. Losing or changing an encryption key can make previously encrypted wallet material unrecoverable; plan key storage and rotation before enabling wallet features.

Never commit .env files, wallet keys, API tokens or populated runtime state.

## Legacy runtime cleanup\n\nThe removed simulator previously stored Redis keys named `soul:paper_wallet:state`, `soul:paper_wallet:positions`, and `soul:paper_wallet:history`. If those keys exist in a deployed Redis instance, remove them as a one-time cleanup after taking any required backup. The application no longer reads or writes them. Local tracked paper-wallet JSON and simulator test scripts were removed from the repository.\n\n## Data-quality rules

A security check must not invent holder counts, bundle percentages, sniper metrics, developer balances or holder addresses. Metrics are included only when returned by the upstream source. Missing holder-distribution data fails the concentration check. The direct-RPC fallback checks mint authority fields only; it cannot verify LP lock/burn status and therefore never returns an approved result.

The 24-hour statistics endpoint returns null for unavailable performance metrics when there are no signals, rather than displaying sample win rates or a fabricated best token.

## Remaining work before any public deployment

- Review and remove previously tracked runtime JSON and local executable artifacts after preserving any required data.
- Review historical repository commits for accidentally published secrets or personal data; rotate any exposed credentials. Removing a file in a new commit does not erase it from Git history.
- Implement proper authentication and authorization for state-changing Telegram administrative actions.
- Review all Telegram command copy and UI controls so they accurately describe disabled transaction features.
- Review database access controls, Prisma schema constraints, rate limits, request validation, logging and deployment network policy.
- Add unit and integration tests for the monitoring pipeline and security result classification.
- Confirm third-party API data freshness and source provenance.

## CI

GitHub Actions runs npm ci, Prisma client generation and the TypeScript build with read-only repository permissions. A successful build is not a security certification and does not prove external integrations work.
