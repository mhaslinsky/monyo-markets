## Context

A four-model approach panel (PER-782, 2026-12-02) reviewed a fork of katherineworden/prediction-bot and rejected it unanimously. That bot uses the deprecated `@slack/events-api`, a limit-order book that rarely fills with few players, floating-point money and admin-only market creation. On every boot it also replays a bundled class history over saved state. This design records the panel's agreed requirements and the operator's later decisions (allowance, bankruptcy, the light people-market rule, the redemption wording).

Expected load: a few dozen players, a handful of open markets at a time, bursts around events. It starts with a small group in one channel.

## Goals / Non-Goals

**Goals:**
- Every bet fills immediately at a quoted price, and prices move as people bet.
- Credits and shares are always whole numbers; nobody can mint credits through rounding.
- Permissions are enforced in the engine, not only in Slack handlers.
- A restart never loses or rewrites state; a corrupt file is refused, not silently replaced.
- The engine is testable without Slack, with an injected clock and data path.

**Non-Goals:**
- Real money, perks or redemption (a later page), web UI, charts, multiple workspaces.
- Admin pre-approval of markets, keyword screening, an AI taste judge (possible later work).
- High availability: one process by design.

## Decisions

**Fresh repo, not a fork.** Almost none of upstream survives the required changes, and its deletions alone exceed one PR. The README credits the original; no upstream data files are copied.

**House market maker (LMSR) over an order book, a parimutuel pool or fixed odds.** An order book leaves bets unfilled when few people play. A pool has no selling and rewards late bets. Fixed odds don't move. LMSR prices a binary market from the outstanding YES and NO share counts with cost `C = b · ln(e^(qY/b) + e^(qN/b))`, computed in log-sum-exp form. The house's worst-case loss per market is `b · ln 2` credits; `b` defaults to 100 (about 70 credits) and is configurable.

**Bet by credits to spend; one credit per winning share.** The player names an amount; the engine fills the largest whole share count whose cost, rounded up, fits. A zero-share fill is refused. Sells are rounded down and limited to shares held. One-credit shares keep steps fine enough for a 1,000-credit bankroll.

**Quotes are bound and rechecked.** A quote shown on a button carries actor, market, side, amount and an expiry. Confirming it rechecks the price; if the price moved, the player gets a fresh quote instead of a fill.

**Net-credits ledger per user per market.** Every buy, sell and payout adjusts the user's net for that market. Void reverses the net exactly, even after sells or resolution. A void that leaves a balance negative is allowed; while negative, the player can sell but not buy. The panel considered holding sell proceeds until settlement instead and preferred the ledger (three of four families).

**Lifecycle.** Status is one of open, closed, resolved, voided. Close time is stored in UTC, shown in ET, and enforced at bet time; "closed" is derived from the clock, with no timer. The creator may close early. Resolution requires close; the creator or an admin resolves, and only an admin voids, including after resolution. Resolve and void each happen at most once and exclude each other.

**Creators may not bet on their own markets.** All four panel families asked for this; it removes the incentive to resolve in their own favour.

**People markets, kept light (operator ruling).** The creation modal asks: not about a job, about my own job, or about someone else's job. The engine refuses the third. Every market is announced in one configured channel with the creator's name and a Report button that DMs admins; admins can void.

**Allowance (operator decision).** Every player gets a configured amount each configured period (weekly, monthly or quarterly; default 100 weekly), credited on their first action in a new period. Missed periods are not back-paid.

**Bankruptcy (operator decision).** A player under 50 credits who holds no shares in an unsettled market may reset to 500, at most once per calendar month in ET. The reset count is permanent, shown on the leaderboard and balance view, and announced in the channel. The open-position rule stops a reset while a winning bet is pending.

**Anti-spam.** Each creator may have a configured number of unsettled markets and a configured number of creations per rolling 7 days.

**Leaderboard.** Ranks by cash plus the rounded-down value of selling every open position now (not price times shares, which a player can inflate by buying their own position). Ties break by Slack user ID.

**One JSON state file.** `DATA_DIR/state.json` with a `schemaVersion`; one path for load and save. A missing file starts empty; a corrupt file or an unknown schema refuses to start. Each mutation runs synchronously from check to save: write a temp file in the same directory, fsync it and the directory, rename. A failed save fails the action and leaves memory unchanged. A good boot copies the file to `state.json.bak`. A crash-released lock in `DATA_DIR` prevents a second process, and processed Slack interaction IDs are stored for idempotency. A database was rejected as more than this scale needs.

**Slack layer.** Bolt 5.1.0 in Socket Mode; `/market` with subcommands (create, list, balance, positions, leaderboard, bankrupt) answered ephemerally; no `@bot` text commands and no `message` event subscription. Acknowledge within three seconds. Escape `&`, `<` and `>` in user text and cap modal input lengths. Store channel and `ts` per market and re-render the post from state after each commit; a failed post update is logged, not fatal, because the engine stays authoritative.

**TypeScript on Node 24 without a build step.** Node runs erasable-syntax TypeScript directly; `tsc --noEmit` checks types; `node:test` runs the tests.

## Risks / Trade-offs

- [The people-market rule is self-reported; someone can mislabel a market] → public attribution, Report button, admin void; an AI taste judge is a possible later ticket.
- [A dev process using production tokens silently takes a share of Socket Mode events] → the README requires a separate Slack app for development.
- [Total credits grow with the allowance and resets, so the leaderboard favours long-time players] → acceptable; prizes, if any, can be per season.
- [Slack post updates can fail and leave stale buttons] → the engine rejects stale actions; the next commit re-renders.
- [Credit Genie workspace approval for a custom app is unconfirmed] → build and smoke-test in a test workspace; ask a workspace admin before rollout.

## Migration Plan

New repository, nothing to migrate. Deploy one Docker container with `DATA_DIR` on a volume; rollback is stopping the container, and the state file stays.

## Open Questions

- Which machine hosts the container (unprobed).
- Who are the initial admins.
