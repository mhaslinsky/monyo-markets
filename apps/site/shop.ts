import { createShopRoute } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & { monyoShopRoute?: ReturnType<typeof createShopRoute> };

export function shopRoute() {
  return processState.monyoShopRoute ??= createShopRoute(readSiteConfig(), Date.now);
}
