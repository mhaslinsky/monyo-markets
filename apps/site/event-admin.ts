import { createEventAdminRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { readStateRevision } from "./snapshots.ts";

const processState = globalThis as typeof globalThis & { monyoEventAdmin?: ReturnType<typeof createEventAdminRoute> };

export function eventAdministration() {
  return processState.monyoEventAdmin ??= createEventAdminRoute(readSiteConfig(), readStateRevision, Date.now);
}
