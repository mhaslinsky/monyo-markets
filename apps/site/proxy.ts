import {
  CALLBACK_PATH, callbackFailure, getSession, html, page, requestUrl, START_PATH,
  playerAdminRefusal,
} from "@monyo-markets/site-server";
import { hasAdminAccess, hasStaffAccess } from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { canSeeCosmetics, canViewPlayerProfile, findEvent, findMarket, NEW_EVENT_PATH } from "@monyo-markets/contract";
import { NextResponse } from "next/server.js";
import type { NextRequest } from "next/server.js";
import { authResponse, isBackgroundRequest, navigationRefusal, protectedRefusal, protectedSession, signedInSession } from "./auth.ts";
import { readSiteConfig } from "./config.ts";
import { currentSiteRequest, leaderboardPath, marketPathPrefix, resultsPath, marketActionRoute } from "./instrumentation-node.ts";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";
import { readStateRevision } from "./snapshots.ts";
import { readStateSnapshot } from "./snapshots.ts";
import { notificationsOptOutPage } from "./result-dms.ts";
import { decodeLocalPath, trailingSlashLocationHeader, trailingSlashRoute } from "./trailing-slash.ts";

import { appIcons, manifestPath, offlinePath, registrationPath, touchIconPath, workerPath } from "./pwa.ts";
import { eventEditRoute, eventRoute, notFoundHome, notFoundTitle, shopPath } from "./app/site-route.ts";
import { colorModePath } from "./app/color-mode.ts";

const publicPaths = new Set([
  // Browsers can request tab icons before sign-in.
  "/favicon.ico", "/icon.svg",
  "/healthz", "/robots.txt", "/plain.css", "/site.js", START_PATH, CALLBACK_PATH, trailingSlashRoute,
  colorModePath, manifestPath, offlinePath, registrationPath, touchIconPath, workerPath, ...appIcons.map(icon => icon.src),
]);
const sessionOnly = new Set(["/auth/logout", "/refused"]);
const unauthorized: AuthResponse = { status: 401, headers: {}, body: "" };
const marketNotFound = page("Monyo Markets", html`<h1>Market not found</h1><a href="/">Markets</a>`);
const siteNotFound = page("Monyo Markets", html`<h1>${notFoundTitle}</h1><a href="/">${notFoundHome}</a>`);

// Next buffers proxy bodies before calling route handlers, which would delay the form upload limits.
export const config = { matcher: ["/((?!probe/balance$|bonyo/chat$|announcement/dismiss$|create/submit$|me/(?:reset|patch-notes|shop|notifications|push)$|admin/(?:events|flags)/submit$|events/submit$|admin/players/[UW][A-Z0-9]+/submit$|markets/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(?:trade|manage)$).*)"] };

const errorDocument = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Something went wrong</title></head>
  <body><main><h1>Something went wrong</h1><a href="/">Home</a><form class="sign-out" method="post" action="/auth/logout"><button>Sign out</button></form></main></body>
</html>`;

function accessRefusal(request: NextRequest, path: string, config: ReturnType<typeof readSiteConfig>, target: string) {
  const { headers, method } = request;
  if (path === START_PATH && method === "GET" && isBackgroundRequest(headers)) return unauthorized;
  if (publicPaths.has(path) || path.startsWith("/_next/static/")) return null;

  const refusal = sessionOnly.has(path)
    ? (getSession(headers.get("cookie"), config.secret) ? null : unauthorized)
    : protectedRefusal(headers, config);
  return refusal && navigationRefusal(request, refusal, target);
}

function isMarketPath(path: string | null) {
  return path === "/markets" || path?.startsWith(marketPathPrefix) === true;
}

export function proxy(request: NextRequest) {
  const headers = new Headers(securityHeaders);
  const { pathname, search } = request.nextUrl;
  const siteRequest = currentSiteRequest();
  const target = siteRequest?.target ?? pathname + search;
  const rawPath = target.split("?", 1)[0];
  const rawMarket = rawPath.startsWith(marketPathPrefix);
  const decoded = decodeLocalPath(pathname);
  const marketRequest = rawMarket || rawPath === "/markets" || isMarketPath(pathname) || isMarketPath(decoded);
  const leaderboardRequest = !marketRequest && pathname === leaderboardPath;
  const resultsRequest = !marketRequest && pathname === resultsPath;
  const profilePath = marketRequest ? undefined : siteRequest?.profilePath;
  const redirecting = pathname.length > 1 && pathname.endsWith("/");
  const canonicalPath = redirecting ? pathname.replace(/\/+$/, "") : pathname;
  // The color mode script sets its own caching: long for the current version, none otherwise.
  if (!pathname.startsWith("/_next/static/") && pathname !== colorModePath) {
    headers.set("Cache-Control", privateCacheHeaders["Cache-Control"]);
  }

  const routePath = marketRequest ? "/markets" : canonicalPath;
  const callback = routePath === CALLBACK_PATH;
  if (callback) headers.set("Referrer-Policy", callbackSecurityHeaders["Referrer-Policy"]);
  const reject = (status: number, headers: Record<string, string> = {}) =>
    authResponse(callback ? callbackFailure(status, headers) : { status, headers, body: "" }, callback);
  const config = readSiteConfig();
  let legacyPath: string | undefined;
  try {
    if (marketRequest || leaderboardRequest || resultsRequest || profilePath) {
      const url = requestUrl(target, config.origin);
      decodeURI(rawMarket ? url.search : target);
      legacyPath = rawMarket ? rawPath : url.pathname;
    } else {
      if (decoded === null) return reject(400);
      decodeURI(search);
    }
  } catch {
    return reject(400);
  }

  const incoming = request.headers;
  if ((marketRequest || pathname !== "/healthz") && incoming.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (incoming.has("expect")) return reject(417, { Connection: "close" });

  const sendSiteNotFound = () => {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new NextResponse(siteNotFound, { status: 404, headers });
  };
  if (routePath === shopPath) {
    const access = protectedSession(incoming, config);
    if (access.refusal) return sendSiteNotFound();
    if (!siteRequest) return reject(500);
    if (siteRequest.closed) return reject(204);
    if (!redirecting) {
      const state = readStateSnapshot();
      if (!canSeeCosmetics(state, access.userId)) return sendSiteNotFound();
      siteRequest.shop = state;
    }
  } else if (profilePath && siteRequest && legacyPath !== undefined) {
    const access = protectedSession(incoming, config);
    if (access.refusal) {
      if (config.action && legacyPath === "/me" && siteRequest.method === "GET" && !isBackgroundRequest(incoming)) {
        const session = signedInSession(incoming, config.secret);
        if (session) return authResponse(notificationsOptOutPage(access.refusal.status, session.userId, session.session, config.secret));
      }
      return authResponse(navigationRefusal(request, access.refusal, target));
    }
    const player = /^\/players\/([^/]+)$/.exec(legacyPath);
    if (legacyPath !== "/me" && !player) return reject(404);
    if (siteRequest.method !== "GET") return reject(405, { Allow: "GET" });
    if (siteRequest.closed) return reject(204);
    const subject = player ? decodeURIComponent(player[1]) : access.userId;
    try {
      const state = readStateSnapshot();
      if (player && !canViewPlayerProfile(subject, state.players, access.directory.members)) return reject(404);
      siteRequest.profile = { state, viewer: access.userId, subject };
    } catch {
      headers.set("Content-Type", "text/html; charset=utf-8");
      return new NextResponse(errorDocument, { status: 500, headers });
    }
  } else if (/^\/admin\/players\/[^/]+$/.test(decoded?.replace(/\/+$/, "") ?? "")) {
    const access = protectedSession(incoming, config);
    if (access.refusal) return authResponse(navigationRefusal(request, access.refusal, target));
    const refusal = playerAdminRefusal(readStateRevision(), access.userId);
    if (refusal) return authResponse(refusal);
  } else {
    const refusal = accessRefusal(request, routePath, config, target);
    if (refusal) return authResponse(refusal);
  }
  if (routePath === "/admin") {
    const snapshot = readStateRevision(true);
    if (snapshot.fallback) return reject(503);
    if (!hasStaffAccess(snapshot.value, signedInSession(incoming, config.secret)?.userId)) return reject(404);
  }
  if (marketRequest && legacyPath !== undefined) {
    if (!isMarketPath(legacyPath)) return reject(404);
    if (marketActionRoute.test(legacyPath)) return reject(405, { Allow: "POST" });
    if (request.method !== "GET") return reject(405, { Allow: "GET" });
    if (!siteRequest) throw new Error("Missing site request context");
    if (siteRequest.closed) return reject(204);
    const state = readStateSnapshot();
    const stored = findMarket(state, legacyPath.slice(marketPathPrefix.length),
      hasAdminAccess(state, signedInSession(incoming, config.secret)?.userId));
    if (!stored) {
      headers.set("Content-Type", "text/html; charset=utf-8");
      return new NextResponse(marketNotFound, { status: 404, headers });
    }
    siteRequest.market = { state, stored };
  } else if (!redirecting && pathname !== NEW_EVENT_PATH && (eventRoute.test(pathname) || eventEditRoute.test(pathname))) {
    if (!siteRequest) return reject(500);
    if (siteRequest.closed) return reject(204);
    const state = readStateSnapshot();
    const editing = eventEditRoute.test(pathname);
    const eventId = decoded?.slice("/events/".length);
    const event = findEvent(state, editing ? eventId?.slice(0, -"/edit".length) : eventId);
    if (!event || (editing && (event.kind !== "event" || event.createdBy !== signedInSession(incoming, config.secret)?.userId))) {
      return sendSiteNotFound();
    }
    siteRequest.event = state;
  } else if (leaderboardRequest || resultsRequest) {
    if (!siteRequest) return reject(500);
    if (legacyPath !== pathname) return reject(404);
    if (siteRequest.method !== "GET") return reject(405, { Allow: "GET" });
    if (siteRequest.closed) return reject(204);
    try {
      const state = readStateSnapshot();
      if (resultsRequest) siteRequest.results = state;
      else siteRequest.leaderboard = state;
    } catch (error) {
      console.error(resultsRequest ? "Results snapshot unavailable" : "Leaderboard snapshot unavailable", error);
      return reject(500);
    }
  }
  if (decoded === "/500" || decoded?.toLowerCase() === "/_global-error") {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new NextResponse(errorDocument, { status: 500, headers });
  }

  if (!redirecting && !incoming.has(trailingSlashLocationHeader)) {
    return NextResponse.next({ headers });
  }

  const forwarded = new Headers(incoming);
  forwarded.delete(trailingSlashLocationHeader);
  if (redirecting) forwarded.set(trailingSlashLocationHeader, canonicalPath + search);
  return NextResponse.next({ headers, request: { headers: forwarded } });
}
