import { createTradeActions } from "@monyo-markets/site-server";
import type { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & { monyoTradeActions?: ReturnType<typeof createTradeActions> };

export function tradeActions(config: ReturnType<typeof readSiteConfig>) {
  return processState.monyoTradeActions ??= createTradeActions(config, Date.now, console.log);
}
