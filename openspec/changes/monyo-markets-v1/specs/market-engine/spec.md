## ADDED Requirements

### Requirement: House market maker prices binary markets
The engine SHALL price each YES/NO market with the logarithmic market scoring rule over outstanding YES and NO shares, computed in log-sum-exp form, with liquidity parameter `b` configurable and defaulting to 100. A new market SHALL start at 50% YES. Floating point SHALL appear only inside the cost function; every charge, proceeds amount, balance, share count and payout SHALL be a whole number.

#### Scenario: New market starts even
- **WHEN** a market is created
- **THEN** its YES price is 50% and its YES and NO prices sum to 100%

#### Scenario: Price moves with bets
- **WHEN** a player buys YES
- **THEN** the YES price rises and the NO price falls by the same amount

#### Scenario: House loss is bounded
- **WHEN** any sequence of trades is followed by resolution either way
- **THEN** the house pays out at most `ceil(b · ln 2)` credits more than it took in for that market

### Requirement: Bets are placed by credits to spend
A buy SHALL name a whole number of credits to spend. The engine SHALL fill the largest whole share count whose cost, rounded up, fits that amount, SHALL charge exactly that rounded-up cost, and SHALL refuse a fill of zero shares. A sell SHALL name a whole share count no greater than the shares held, and its proceeds SHALL be rounded down. Each winning share SHALL pay one credit.

#### Scenario: Round trip never profits
- **WHEN** a player buys shares and immediately sells the same shares
- **THEN** the player's balance is less than or equal to what it was before the buy

#### Scenario: Splitting a bet is never cheaper
- **WHEN** a player spends the same total in several smaller buys instead of one
- **THEN** the player receives no more shares than the single buy would have given

#### Scenario: Zero-share fill refused
- **WHEN** a player offers fewer credits than the price of one share
- **THEN** the bet is refused and no state changes

#### Scenario: Selling unheld shares refused
- **WHEN** a player tries to sell more shares than they hold
- **THEN** the sell is refused and no state changes

#### Scenario: Integers survive random trading
- **WHEN** 1,000 seeded random trades run across several players
- **THEN** every balance, share count and ledger value is a safe integer

### Requirement: Quotes are bound and rechecked
A quote SHALL be bound to the actor, market, side, amount and an expiry. Confirming a quote SHALL recheck the price, balance and market status at execution, and SHALL return a fresh quote instead of filling when the price changed or the quote expired.

#### Scenario: Stale quote is re-quoted
- **WHEN** another trade moves the price between a quote and its confirmation
- **THEN** the confirmation does not fill and the player receives a fresh quote

#### Scenario: Quote used by someone else
- **WHEN** a player confirms a quote bound to a different player
- **THEN** the confirmation is refused

### Requirement: Permissions are enforced in the engine
Every engine operation SHALL take the acting Slack user ID. Markets SHALL store their creator. Only the creator or an admin SHALL resolve a market; only an admin SHALL void one. A creator SHALL NOT trade in their own market, including when the creator is an admin.

#### Scenario: Non-creator resolution refused
- **WHEN** a player who is neither the creator nor an admin resolves a market
- **THEN** the engine refuses it, even when called directly without Slack

#### Scenario: Non-admin void refused
- **WHEN** a non-admin voids a market
- **THEN** the engine refuses it

#### Scenario: Creator cannot bet on own market
- **WHEN** a market's creator tries to buy or sell in it
- **THEN** the engine refuses the trade

### Requirement: Market lifecycle
A market SHALL have exactly one status: open, closed, resolved or voided. Creation SHALL require a question, resolution criteria and a close time in the future. The close time SHALL be stored in UTC and "closed" SHALL be derived from the clock at call time. The creator MAY close the market early. Trading SHALL be refused after close, resolution or void. Resolution SHALL require the market to be closed. Resolve and void SHALL each happen at most once and SHALL exclude each other, except that an admin MAY void a resolved market.

#### Scenario: Trading after close refused
- **WHEN** a player bets on a market whose close time has passed
- **THEN** the bet is refused

#### Scenario: Resolution before close refused
- **WHEN** the creator resolves a market that is still open
- **THEN** the engine refuses it

#### Scenario: Early close then resolve
- **WHEN** the creator closes a market early and then resolves it
- **THEN** both succeed and winners are paid one credit per winning share

#### Scenario: Double resolution refused
- **WHEN** a resolved market is resolved again
- **THEN** the engine refuses it

### Requirement: Void reverses each player's net exactly
The engine SHALL keep, per player per market, the net credits from buys, sells and payouts. Voiding SHALL reverse each player's net exactly and clear their shares in that market. A void MAY leave a balance negative; while negative, the player SHALL be able to sell but SHALL NOT be able to buy.

#### Scenario: Void after buys and sells
- **WHEN** players buy, some sell at a profit, and an admin voids the market
- **THEN** each player's balance equals what it would have been without that market

#### Scenario: Void after resolution
- **WHEN** an admin voids a resolved market
- **THEN** payouts are reversed along with the trades

#### Scenario: Negative balance blocks buys only
- **WHEN** a void leaves a player below zero
- **THEN** the player cannot buy but can still sell shares in other markets

### Requirement: People markets are limited to the creator
Creating a market SHALL require one of: not about a job, about my own job, or about someone else's job. The engine SHALL refuse the third.

#### Scenario: Market about someone else's job refused
- **WHEN** a player creates a market declared as about someone else's job
- **THEN** the engine refuses it

#### Scenario: Market about own job allowed
- **WHEN** a player creates a market declared as about their own job
- **THEN** the market is created

### Requirement: Creation limits
The engine SHALL cap each creator's unsettled markets (open or closed, not yet resolved or voided) and each creator's creations per rolling 7 days, both configurable.

#### Scenario: Over the unsettled cap
- **WHEN** a creator at the unsettled-market cap creates another market
- **THEN** the engine refuses it

### Requirement: Starting balance and allowance
A new player SHALL start with 1,000 credits. Every player SHALL receive a configured allowance once per configured period (weekly, monthly or quarterly; default 100 weekly), credited on their first action in a new period. Missed periods SHALL NOT be back-paid.

#### Scenario: Allowance at period boundary
- **WHEN** a player acts for the first time in a new period
- **THEN** they receive the allowance once

#### Scenario: Second action in the same period
- **WHEN** the same player acts again in that period
- **THEN** no further allowance is credited

#### Scenario: Skipped period
- **WHEN** a player returns after missing two periods
- **THEN** they receive one allowance, not three

### Requirement: Bankruptcy reset is limited and recorded
A player whose balance is under a configured threshold (default 50) and who holds no shares in an unsettled market SHALL be able to reset to a configured amount (default 500), at most once per calendar month in US Eastern time. Each reset SHALL increment a permanent bankruptcy count for that player.

#### Scenario: Reset refused above threshold
- **WHEN** a player with 50 or more credits declares bankruptcy
- **THEN** the engine refuses it

#### Scenario: Reset refused with open positions
- **WHEN** a player holding shares in an unsettled market declares bankruptcy
- **THEN** the engine refuses it

#### Scenario: Second reset in a month refused
- **WHEN** a player who reset earlier this month declares bankruptcy again
- **THEN** the engine refuses it

### Requirement: Leaderboard
The leaderboard SHALL rank players by cash plus the rounded-down proceeds of selling every open position now, SHALL show each player's bankruptcy count, and SHALL break ties by Slack user ID.

#### Scenario: Position valued at sale proceeds
- **WHEN** a player holds a large position that would move the price if sold
- **THEN** the leaderboard values it at the proceeds of selling it, not price times shares
