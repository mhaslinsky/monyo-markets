import { activeTheme, canViewPlayerProfile, eventDirectory, getEntry, lobbyMarkets, MARKET_BOT_PROFILE, NEW_EVENT_PATH, number, playerDisplays, resolvePlayer, view } from "@monyo-markets/contract";
import { tickerContents } from "@monyo-markets/contract/lobby-display";
import { CREATE_PATH, hasAdminAccess, hasStaffAccess, renderMarket, TRADE_COOKIE, tradeForms } from "@monyo-markets/site-server";
import { headers } from "next/headers";
import { connection } from "next/server.js";
import { cache } from "react";
import { protectedSession } from "./auth.ts";
import { readSiteConfig } from "./config.ts";
import { currentSiteRequest } from "./instrumentation-node.ts";
import { readState, readStateRevision } from "./snapshots.ts";
import type { ShellDisplay } from "./app/site-display.ts";
import { faqPath, whatsNewPath } from "./app/site-route.ts";

const globalState = globalThis as typeof globalThis & {
  monyoShellStamp?: ShellDisplay["stamp"];
};

function nextStamp() {
  const counter = globalState.monyoShellStamp ??= { epoch: Math.floor(performance.timeOrigin), sequence: 0 };
  return { epoch: counter.epoch, sequence: ++counter.sequence };
}

const logMarket = (id: string, error: unknown) => console.error("Ticker market unavailable", id, error);

export const readSitePage = cache(async () => {
  await connection();
  const config = readSiteConfig();
  const access = protectedSession(await headers(), config);
  const request = currentSiteRequest();
  const pathname = request ? URL.parse(request.target, config.origin)?.pathname ?? null : null;
  const now = Date.now();
  const stamp = nextStamp();
  const empty = {
    pathname, display: { stamp }, access: undefined, state: undefined, market: undefined, profile: undefined, displayPlayer: undefined,
    now, config, candidates: undefined, panel: undefined, trade: undefined, showCosmetics: false, missing: false,
  };
  if (access.refusal || !request || request.closed) return empty;
  const { market, event, profile, leaderboard, results, shop } = request;
  let state;
  try {
    const adminPlayer = /^\/admin\/players\/[^/]+$/.test(pathname ?? "") ? readStateRevision() : undefined;
    if (adminPlayer?.fallback || (adminPlayer && !adminPlayer.value.admins?.includes(access.userId))) return empty;
    state = adminPlayer?.value ?? market?.state ?? event ?? profile?.state ?? leaderboard ?? results ?? shop
      ?? (pathname === "/" || pathname === faqPath || pathname === whatsNewPath || pathname === CREATE_PATH || pathname === "/admin" || pathname === NEW_EVENT_PATH ? await readState() : undefined);
  } catch (error) {
    return { ...empty, error };
  }
  if (request.closed) return empty;
  if (!state) return { ...empty, missing: true };
  const directory = state.botUserId
    ? { ...access.directory, profiles: new Map(access.directory.profiles).set(state.botUserId, MARKET_BOT_PROFILE) }
    : access.directory;
  const { displayPlayer, showCosmetics } = playerDisplays(state, access.userId, directory);
  const summaries = Object.values(state.markets).filter(market => !market.deletedAt)
    .flatMap(market => renderMarket(market.id, logMarket, () => [view(market, now)]) ?? []);
  const candidates = lobbyMarkets(state, now, summaries);
  const { items, repeatCount } = tickerContents(candidates, logMarket);
  const trade = config.action ? config.secret : undefined;
  const panel = market && trade
    ? tradeForms(trade, () => now).state(access.cookies.get(TRADE_COOKIE), access.userId, market.stored.id)
    : undefined;
  const display: ShellDisplay = {
    stamp, viewerId: access.userId, bonyoChat: config.modelHelper !== undefined, theme: activeTheme(now, state.themeOverride),
    consoleLabel: hasAdminAccess(state, access.userId) ? "Admin" : hasStaffAccess(state, access.userId) ? "Moderator" : undefined,
    filledBuyPath: panel?.kind === "filled" && panel.quote.trade === "buy" ? pathname ?? undefined : undefined,
    openCount: candidates.filter(({ status }) => status !== "locked").length,
    events: eventDirectory(state, now),
    showShop: showCosmetics,
    canCreateEvent: Boolean(config.action),
    wallet: { balance: number.format(getEntry(state.players, access.userId)?.balance ?? 1000),
      player: resolvePlayer(access.userId, directory.profiles, canViewPlayerProfile(access.userId, state.players, directory.members)) },
    ticker: { items: items.map(({ id, question, status, prices }) => ({ id, question, status, prices })), repeatCount },
  };
  return { pathname, display, access: { ...access, directory }, config, state, market, profile, displayPlayer, now, candidates, panel, trade, showCosmetics, missing: false };
});
