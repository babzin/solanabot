# SolanaBot

SolanaBot is a multi-source Solana token monitoring and alerting project. It collects token and market information from public data providers, normalizes and deduplicates incoming records, applies risk-oriented checks, and presents monitoring signals through a web terminal and Telegram.

## Current scope

- Token discovery from multiple external data sources.
- Deduplication and normalization of incoming token records.
- Token metadata and market-data checks.
- AI-assisted narrative and risk signal summaries.
- Caching, timeouts and request handling for external providers.
- Telegram notifications and monitoring workflows.
- Price milestone tracking and monitoring analytics.
- Read-only web terminal and monitoring APIs.

## Trading status

- Paper trading and simulated portfolio features have been removed.
- Live buy, sell, exit, withdrawal and admin fee-transfer execution remain disabled.
- Auto-Snipe preferences and wallet configuration may remain as legacy settings, but they do not enable live execution in this build.
- Do not connect a funded wallet or expose the service publicly while the security review remains incomplete.

## Data limitations

External data can be incomplete, delayed, unavailable or incorrect. Missing values must not be represented as verified on-chain metrics. Risk checks are signals, not guarantees of safety or performance.

## Local development

1. Clone the repository.
2. Install dependencies using the package manager and lockfile.
3. Configure required service credentials in a local environment file.
4. Generate the Prisma client and run the TypeScript build.
5. Start services using the scripts defined in package.json.

Never commit API keys, Telegram tokens, wallet secrets or populated environment files.

## Responsible use

- Treat provider data as untrusted and potentially stale.
- Do not interpret risk checks as guarantees.
- Keep wallet keys and credentials out of source control.
- Test changes in a safe environment.
- Do not present monitoring signals as financial advice or simulated/live performance.

## Author

Babs Ahmed · [GitHub](https://github.com/babzin) · [LinkedIn](https://www.linkedin.com/in/babs-ahmed-581b5a270) · [X](https://x.com/Saintbabz)
