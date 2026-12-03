## ADDED Requirements

### Requirement: Socket Mode Bolt app with one slash command
The app SHALL run `@slack/bolt` 5.1.0 in Socket Mode and expose `/market` with subcommands create, list, balance, positions, leaderboard and bankrupt. It SHALL NOT handle `@bot` text commands or subscribe to `message` events. Every command and interaction SHALL be acknowledged within three seconds, with `views.open` called before any slow work.

#### Scenario: Create opens a modal
- **WHEN** a player runs `/market create`
- **THEN** a modal opens asking for question, resolution criteria, close time and the job question

#### Scenario: Personal views are private
- **WHEN** a player runs `/market balance`, `positions` or `leaderboard`
- **THEN** the reply is ephemeral and shows credits with the line "Play credits. Can never be redeemed (maybe)."

### Requirement: Market posts reflect state
Each market SHALL be announced in one configured channel, naming its creator, with buy and sell buttons and a Report button that DMs the admins. The app SHALL store each post's channel and `ts` and SHALL re-render the post from state after every committed change; resolved and voided posts SHALL drop their trade buttons, and a voided post SHALL show a tombstone. A failed post update SHALL be logged and SHALL NOT fail the action.

#### Scenario: Price shown after a bet
- **WHEN** a bet commits
- **THEN** the market post shows the new YES percentage

#### Scenario: Voided post
- **WHEN** an admin voids a market
- **THEN** its post shows it was voided and has no trade buttons

### Requirement: Bets go through a quote
Pressing buy or sell SHALL show the player an ephemeral quote (shares, total credits, price before and after) with a confirm button carrying the bound quote. Confirmation SHALL be passed to the engine, and a moved price SHALL show the fresh quote.

#### Scenario: Confirm a quote
- **WHEN** a player confirms an unexpired quote at an unchanged price
- **THEN** the bet fills and the player sees an ephemeral confirmation

### Requirement: User text cannot ping or spoof
All user-written text SHALL have `&`, `<` and `>` escaped before it is posted, and every modal text input SHALL set a `max_length`. Credits SHALL never be shown with `$`.

#### Scenario: Channel ping in a question
- **WHEN** a market question contains `<!channel>`
- **THEN** the post shows the text literally and nobody is pinged

### Requirement: Engine refusals are shown, not swallowed
Every engine refusal SHALL reach the player as a short ephemeral message or a modal field error. A refused market about someone else's job SHALL appear as a modal field error.

#### Scenario: Refused job market
- **WHEN** a player submits the create modal with "about someone else's job"
- **THEN** the modal shows a field error and no market is created

### Requirement: Bankruptcy is announced
A successful bankruptcy reset SHALL be announced in the market channel naming the player and their bankruptcy count.

#### Scenario: Reset announced
- **WHEN** a player resets
- **THEN** the channel shows a post naming them and their new count

### Requirement: Startup checks configuration
Startup SHALL refuse to start with a named error when the bot token, the app-level token, the market channel or `ADMIN_USER_IDS` is missing or empty, or when `DATA_DIR` is not writable.

#### Scenario: Missing admin list
- **WHEN** the app starts with `ADMIN_USER_IDS` empty
- **THEN** it exits with an error naming `ADMIN_USER_IDS`
