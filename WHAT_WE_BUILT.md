# SolanaBot: Monitoring and Alerting

## Current scope

SolanaBot contains a TypeScript/Fastify service, token discovery and monitoring modules, Telegram integration, a web terminal, a Prisma data layer, and market/risk analysis workflows.

This document avoids claims of production readiness, guaranteed uptime, verified profitability, or complete security. Those properties require operational measurements and independent testing.

## Operating restrictions

- Paper trading and simulated portfolio features have been removed.
- Live buy and sell execution is disabled in the core sniper service.
- Live trade and exit API endpoints return disabled responses.
- Wallet withdrawals are disabled.
- Admin fee transfers and sweeps are disabled.
- Public tunnels are disabled by default.
- Admin API access fails closed when a strong configured secret is missing.

## Monitoring and data interpretation

Token discovery, external market data, Telegram notifications, dashboard APIs and security checks depend on third-party services and local configuration. Data can be delayed, incomplete, unavailable or incorrect.

Security results are not guarantees. The RPC fallback can inspect mint authority fields but cannot establish LP lock/burn status. It therefore does not approve a token. Holder and bundle metrics are shown only when actual upstream records exist. Empty datasets do not receive sample performance values.

## Repository and deployment notes

- Install with the lockfile using npm ci.
- Generate the Prisma client and compile with npm run build.
- Configure secrets through environment variables; never commit populated .env files or wallet material.
- ADMIN_SECRET_KEY must be at least 32 characters.
- ENCRYPTION_MASTER_KEY must be exactly 64 hexadecimal characters if wallet-encryption utilities are used.
- ENABLE_TUNNEL defaults to false.
- Runtime JSON and local executable files should not be committed. Ignore rules do not untrack files that are already committed.
- A successful TypeScript build does not certify security or validate live external integrations.

See docs/SECURITY_AND_IMPLEMENTATION_REVIEW.md for known deployment blockers and follow-up work.
