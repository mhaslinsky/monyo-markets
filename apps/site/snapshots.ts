import { join } from "node:path";
import { parseState } from "@monyo-markets/contract";
import type { State } from "@monyo-markets/contract";
import { snapshotReader } from "@monyo-markets/site-server";
import { connection } from "next/server.js";
import { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & { monyoReadState?: () => State };

export function readStateSnapshot() {
  const read = processState.monyoReadState ??= snapshotReader(
    join(readSiteConfig().dataDir, "state.json"), parseState, () => console.error("state.json reload failed"),
  );
  return read();
}

export async function readState() {
  await connection();
  return readStateSnapshot();
}
