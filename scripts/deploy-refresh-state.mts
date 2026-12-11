import {
  chownSync, copyFileSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${label} in the live snapshot.`);
  }
  return value as Record<string, unknown>;
}

export function stateForDev(json: string): string {
  const state = record(JSON.parse(json), "state");
  record(state.players, "players");
  const pending: object[] = [state];
  while (pending.length) {
    const current = pending.pop()!;
    for (const [key, value] of Object.entries(current)) {
      if (value === null || typeof value !== "object") continue;
      if (key === "notifications" && !Array.isArray(value)) {
        delete value.resultPush;
      }
      pending.push(value);
    }
  }
  return JSON.stringify(state);
}

function refreshState(live: string, dev: string) {
  const livePath = realpathSync(live);
  const devPath = realpathSync(dev);
  if (livePath === devPath) {
    throw new Error("State refresh requires distinct source and destination directories.");
  }
  const scratch = mkdtempSync(join(devPath, ".refresh-"));
  const state = join(scratch, "state.json");
  const directory = join(scratch, "directory.json");
  try {
    writeFileSync(state, stateForDev(readFileSync(join(livePath, "state.json"), "utf8")), { mode: 0o600 });
    copyFileSync(join(livePath, "directory.json"), directory);
    JSON.parse(readFileSync(directory, "utf8"));
    chownSync(state, 1000, 1000);
    chownSync(directory, 1000, 1000);
    renameSync(state, join(devPath, "state.json"));
    renameSync(directory, join(devPath, "directory.json"));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [live, dev] = process.argv.slice(2);
  if (!live || !dev) throw new Error("State refresh requires source and destination directories.");
  try {
    refreshState(live, dev);
  } catch {
    console.error("Could not refresh the dev snapshots.");
    process.exitCode = 1;
  }
}
