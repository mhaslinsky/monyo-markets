## ADDED Requirements

### Requirement: One state file with a schema version
All state SHALL live in `DATA_DIR/state.json`, which SHALL carry a `schemaVersion`. Load and save SHALL use the same path. The repository SHALL ship no state or seed data.

#### Scenario: First boot
- **WHEN** the app starts and `state.json` does not exist
- **THEN** it starts with empty state

#### Scenario: Restart keeps everything
- **WHEN** state is saved and a new instance loads it
- **THEN** markets, balances, positions, ledgers, statuses, allowance records, bankruptcy counts and processed interaction IDs are identical

### Requirement: Corrupt state refuses to start
A `state.json` that cannot be parsed or has an unknown `schemaVersion` SHALL stop startup with a named error. After every successful load, the loaded file SHALL be copied to `state.json.bak`.

#### Scenario: Corrupt file
- **WHEN** `state.json` contains invalid JSON
- **THEN** startup fails with an error naming the file, and the file is not overwritten

#### Scenario: Backup on good boot
- **WHEN** a valid `state.json` loads
- **THEN** `state.json.bak` matches it byte for byte

### Requirement: Saves are atomic and failures are loud
Each mutation SHALL run synchronously from its checks through the save. A save SHALL write a temp file in the same directory, fsync the file and the directory, and rename it over `state.json`. A failed save SHALL fail the action and leave the in-memory state as it was before the action.

#### Scenario: Failed save
- **WHEN** the save of a bet fails
- **THEN** the bet is reported as failed and in-memory balances and shares are unchanged

### Requirement: Single instance and idempotency
Startup SHALL take a lock in `DATA_DIR` that a crash releases, and SHALL refuse to start while another process holds it. Processed Slack interaction IDs SHALL be stored in state, and a repeated ID SHALL return the original result without acting again.

#### Scenario: Second process
- **WHEN** a second process starts against the same `DATA_DIR`
- **THEN** it refuses to start

#### Scenario: Duplicate interaction
- **WHEN** the same bet confirmation arrives twice
- **THEN** the bet fills once
