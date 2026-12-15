import { createPlayerEventRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoPlayerEvents?: ReturnType<typeof createPlayerEventRoute> };

export function playerEvents() {
  return processState.monyoPlayerEvents ??= createPlayerEventRoute(readSiteConfig(), readStateRevision, Date.now);
}
