## Why

Monyo wants a lighthearted way for coworkers to bet play credits on office events (holiday party outcomes, whether the coffee machine gets fixed) inside Slack. Existing hosted apps would put a third-party app in the company Slack, and the open-source bot we looked at (katherineworden/prediction-bot) needs nearly every part replaced, so we build a small app of our own and credit it for the idea.

## What Changes

- A new Node 24 TypeScript app on `@slack/bolt` 5.1.0 in Socket Mode, so it needs no public URL.
- A house market maker (Hanson's logarithmic market scoring rule) on binary YES/NO markets, so every bet fills at a quoted price even with few players.
- Whole play credits: 1,000 to start, a configurable allowance per period, and a recorded bankruptcy reset. No transfers. Bot text: "Play credits. Can never be redeemed (maybe)."
- Anyone creates a market; the creator closes and resolves it; admins void it. Creators may not bet on their own markets.
- The job question was removed on 2026-12-05. Market posts name the creator, and the Report button and admin void are the moderation guards until the planned taste judge (PER-858).
- One JSON state file on a Docker volume, single process.

## Capabilities

### New Capabilities

- `market-engine`: pricing, trading, market lifecycle (create, close, resolve, void), permissions, the allowance, bankruptcy and the leaderboard, all independent of Slack.
- `state-storage`: loading and saving the whole state file safely, the single-instance lock and idempotency records.
- `slack-interface`: the `/market` command, modals, market posts, buttons, escaping of user text and startup configuration checks.
- `deployment`: the Slack app manifest, Docker image, README and the smoke run in a test workspace.

### Modified Capabilities

None; this is a new repository.

## Impact

- New repository `monyo-markets`; no existing code changes.
- Dependencies: `@slack/bolt` 5.1.0 (requires Node >=20 and npm >=9.6.4).
- Needs a Slack app with Socket Mode in a test workspace now, and Monyo workspace admin approval before rollout.
- Out of scope: real money, perks and a redemption page (later), a web UI, charts, more than one workspace, admin pre-approval of markets, an AI "bad taste" judge.
