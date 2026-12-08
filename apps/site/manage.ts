import { createManageRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoManageRoute?: ReturnType<typeof createManageRoute> };

export function marketManagement() {
  return processState.monyoManageRoute ??= createManageRoute(readSiteConfig(), readStateRevision, Date.now);
}
