## ADDED Requirements

### Requirement: Committed Slack app manifest
The repository SHALL contain a Slack app manifest with Socket Mode enabled, the `/market` command, interactivity, and the bot scopes `commands` and `chat:write` (plus `im:write` for Report DMs), and no `message` event subscriptions. The README SHALL explain generating the app-level token with `connections:write`.

#### Scenario: App created from the manifest
- **WHEN** a Slack app is created from the committed manifest in a test workspace
- **THEN** the app connects in Socket Mode with no further scope changes

### Requirement: One supported container
The repository SHALL provide a Docker image on Node 24 LTS running as a non-root user, with `DATA_DIR` on a mounted volume. `package.json` SHALL declare `engines` node >=22.18.0 and npm >=9.6.4: Node runs the TypeScript sources directly, which needs 22.18 or later, and `@slack/bolt` 5.1.0 needs node >=20 and npm >=9.6.4.

#### Scenario: State survives container restart
- **WHEN** the container is restarted with the same volume
- **THEN** all markets and balances are present

### Requirement: README covers setup, development and credit
The README SHALL cover creating the Slack app, required environment variables, running with Docker, restoring from `state.json.bak`, using a separate Slack app and tokens for development (Socket Mode splits events across connections), and SHALL credit katherineworden/prediction-bot (MIT) for the idea.

#### Scenario: New operator setup
- **WHEN** someone follows the README in a fresh test workspace
- **THEN** they reach a running bot without reading the source

### Requirement: Smoke run in a test workspace
Before rollout, a smoke run in a test Slack workspace SHALL cover: create a market, two players bet YES and NO and the price moves, a creator bet refused, early close, resolution with payout, leaderboard update, a market about someone else's job refused, a restart keeping state, and a bankruptcy reset announced. A screen capture SHALL be attached to the PR.

#### Scenario: Smoke run passes
- **WHEN** the smoke run is performed against the built container
- **THEN** every listed behaviour is observed and captured
