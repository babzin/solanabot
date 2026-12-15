# SolanaBot: Monitoring and Paper Simulation

## Current verified scope

SolanaBot contains a TypeScript/Fastify service, token discovery and monitoring modules, Telegram integration, a web terminal, a Prisma data layer, and a paper-trading simulator.

This document intentionally avoids claiming production readiness, guaranteed uptime, zero-polling operation, verified profitability, or complete security. Those properties require operational measurements and independent testing that are not established by the repository source alone.

## Operating restrictions

The current security-foundation branch is monitoring and paper-simulation only:

- Live buy and sell execution is disabled in the core sniper service.
- Live trade and exit API endpoints return a disabled response.
- Wallet withdrawals are disabled.
- Admin fee transfers and sweeps are disabled.
- Public tunnels are disabled by default.
- State-changing paper portfolio HTTP endpoints are disabled until authenticated user-level access control exists.
- Admin API access fails closed when a strong configured secret is missing.

## Monitoring and data interpretation

Token discovery, external market data, Telegram notifications, dashboard APIs, and security checks depend on third-party services and local configuration. Data can be delayed, incomplete, unavailable, or incorrect.

Security results are not guarantees. The RPC fallback can inspect mint authority fields but cannot establish LP lock/burn status. It therefore does not approve a token. Holder and bundle metrics are shown only when actual upstream records exist. Empty 24-hour datasets do not receive sample performance values.

Paper-trading results are simulated and must not be represented as live returns or evidence of future performance.

## Repository and deployment notes

- Install with the lockfile using npm ci.
- Generate the Prisma client and compile with npm run build.
- Configure secrets through environment variables; never commit populated .env files or wallet material.
- ADMIN_SECRET_KEY must be at least 32 characters.
- ENCRYPTION_MASTER_KEY must be exactly 64 hexadecimal characters if wallet-encryption utilities are used.
- ENABLE_TUNNEL defaults to false.
- Runtime JSON and local executable files should not be committed. Ignore rules do not untrack files that are already committed; review and preserve existing data before removing tracked state.
- A successful TypeScript build does not certify security or validate live external integrations.

See docs/SECURITY_AND_IMPLEMENTATION_REVIEW.md for known deployment blockers and follow-up work.
