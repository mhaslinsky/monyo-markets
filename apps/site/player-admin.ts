import { createPlayerAdminRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoPlayerAdmin?: ReturnType<typeof createPlayerAdminRoute> };

export function playerAdministration() {
  return processState.monyoPlayerAdmin ??= createPlayerAdminRoute(readSiteConfig(), readStateRevision, Date.now);
}
