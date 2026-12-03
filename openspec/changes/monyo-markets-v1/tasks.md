## 1. Engine and storage

- [x] 1.1 Build the market engine and state storage with no Slack dependency: project scaffold (Node 24, TypeScript run by Node, `tsc --noEmit`, `node:test`), house market maker pricing, bets by credits to spend, bound quotes, permissions, lifecycle, net-credits ledger and void, the people-market rule, creation limits, allowance, bankruptcy, leaderboard, and the state file with atomic saves, corrupt-file refusal, backup, single-instance lock and idempotency; injected clock and data path; tests for every market-engine and state-storage scenario (complexity: judgment) (gate: mutation) Done: mhaslinsky/monyo-markets#1, merged bb42797. Mutation testing dropped by operator decision.

## 2. Slack layer

- [x] 2.1 Build the Bolt Socket Mode app on top of the engine: `/market` and its subcommands, the create modal with field errors, market posts re-rendered from state, buy and sell quotes with confirm, the Report button, bankruptcy announcements, escaping of user text, input length caps, and startup configuration checks; tests for every slack-interface scenario using a fake Slack client (depends on: 1.1) (complexity: standard) (gate: mutation) Done: mhaslinsky/monyo-markets#4, merged 34d67d4. Mutation testing dropped by operator decision.

## 3. Deployment and smoke run

- [ ] 3.1 Add the Slack app manifest, Dockerfile on Node 24 LTS as non-root with `DATA_DIR` on a volume, `engines` matching Bolt 5.1.0, and the README (setup, env vars, Docker, restore from backup, separate dev app, credit to katherineworden/prediction-bot); run the smoke run in a test Slack workspace against the built container and attach the capture to the PR (depends on: 2.1) (complexity: standard) (gate: none)
