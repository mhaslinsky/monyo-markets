import { join } from "node:path";
import { parseState, seedPositionCosts } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { snapshotReader } from "@monyo-markets/site-server";
import { connection } from "next/server.js";
import { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & { monyoReadState?: ReturnType<typeof snapshotReader<State>> };

function stateReader() {
  return processState.monyoReadState ??= snapshotReader(
    join(readSiteConfig().dataDir, "state.json"), (bytes) => {
      const state = parseState(bytes);
      seedPositionCosts(state);
      return state;
    }, () => console.error("state.json reload failed"),
  );
}

export function readStateSnapshot() {
  return stateReader()();
}

export function readStateRevision(force?: boolean) {
  return stateReader().read(force);
}

export async function readState() {
  await connection();
  return readStateSnapshot();
}
