import { createMarketRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoCreateRoute?: ReturnType<typeof createMarketRoute> };

export function marketCreation() {
  return processState.monyoCreateRoute ??= createMarketRoute(readSiteConfig(), readStateRevision, Date.now);
}
