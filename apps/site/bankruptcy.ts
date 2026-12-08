import { createBankruptcyRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoBankruptcyRoute?: ReturnType<typeof createBankruptcyRoute> };

export function bankruptcyRoute() {
  return processState.monyoBankruptcyRoute ??= createBankruptcyRoute(readSiteConfig(), readStateRevision, Date.now);
}
