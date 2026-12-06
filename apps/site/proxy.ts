import {
  CALLBACK_PATH, callbackFailure, getSession, legacySiteHeaders, requestUrl, START_PATH,
} from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { getEntry, isAdminId } from "@monyo-markets/contract";
import { NextResponse } from "next/server.js";
import type { NextRequest } from "next/server.js";
import { authResponse, isBackgroundRequest, navigationRefusal, protectedRefusal, protectedSession } from "./auth.ts";
import { readSiteConfig } from "./config.ts";
import { currentSiteRequest, profileTargetPath } from "./instrumentation-node.ts";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";
import { readStateSnapshot } from "./snapshots.ts";
import { decodeLocalPath, trailingSlashLocationHeader, trailingSlashRoute } from "./trailing-slash.ts";

const faviconPath = "/favicon.ico";
const publicPaths = new Set(["/healthz", faviconPath, "/robots.txt", "/site.css", "/site.js", START_PATH, CALLBACK_PATH, trailingSlashRoute]);
const sessionOnly = new Set(["/auth/logout", "/refused"]);
const unauthorized: AuthResponse = { status: 401, headers: {}, body: "" };

// Next buffers proxy bodies before calling route handlers, which would delay the form upload limits.
export const config = { matcher: ["/((?!probe/balance$|announcement/dismiss$).*)"] };

const errorDocument = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Something went wrong</title></head>
  <body><main><h1>Something went wrong</h1><a href="/">Home</a></main></body>
</html>`;

function accessRefusal(request: NextRequest, path: string, config: ReturnType<typeof readSiteConfig>) {
  const { headers, method } = request;
  if (path === START_PATH && method === "GET" && isBackgroundRequest(headers)) return unauthorized;
  if (publicPaths.has(path) || path.startsWith("/_next/static/")) return null;

  const refusal = sessionOnly.has(path)
    ? (getSession(headers.get("cookie"), config.secret) ? null : unauthorized)
    : protectedRefusal(headers, config);
  return refusal && navigationRefusal(request, refusal);
}

export function proxy(request: NextRequest) {
  const headers = new Headers(securityHeaders);
  const { pathname, search } = request.nextUrl;
  const siteRequest = currentSiteRequest();
  const target = siteRequest?.target ?? pathname + search;
  const profilePath = profileTargetPath(target);
  const redirecting = pathname.length > 1 && pathname.endsWith("/");
  const canonicalPath = redirecting ? pathname.replace(/\/+$/, "") : pathname;
  if (!pathname.startsWith("/_next/static/")) {
    headers.set("Cache-Control", privateCacheHeaders["Cache-Control"]);
  }

  const callback = canonicalPath === CALLBACK_PATH;
  if (callback) headers.set("Referrer-Policy", callbackSecurityHeaders["Referrer-Policy"]);
  const reject = (status: number, headers: Record<string, string> = {}) =>
    authResponse(callback ? callbackFailure(status, headers) : { status, headers, body: "" }, callback);
  const decoded = decodeLocalPath(pathname);
  const config = readSiteConfig();
  try {
    if (profilePath) requestUrl(target, config.origin);
    else if (decoded === null) return reject(400);
    decodeURI(profilePath ? target : search);
  } catch {
    return reject(400);
  }

  const incoming = request.headers;
  if (pathname !== "/healthz" && incoming.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (incoming.has("expect")) return reject(417, { Connection: "close" });

  if (profilePath) {
    const access = protectedSession(incoming, config);
    if (access.refusal) return authResponse(navigationRefusal(request, access.refusal));
    const player = /^\/players\/([^/]+)$/.exec(profilePath);
    if (profilePath !== "/me" && !player) return reject(404);
    if (request.method !== "GET") return reject(405, { Allow: "GET" });
    const subject = player ? decodeURIComponent(player[1]) : access.userId;
    try {
      const state = readStateSnapshot();
      if (player && (!isAdminId(subject) ||
        (!getEntry(state.players, subject) && !access.directory.members.has(subject)))) return reject(404);
      if (!siteRequest) throw new Error("Missing site request context");
      siteRequest.profile = { state, viewer: access.userId, subject };
    } catch {
      headers.set("Content-Type", "text/html; charset=utf-8");
      return new NextResponse(errorDocument, { status: 500, headers });
    }
  } else {
    const refusal = accessRefusal(request, canonicalPath, config);
    if (refusal) return authResponse(refusal);
  }
  if (pathname === faviconPath) {
    if (request.method === "GET") return new NextResponse(null, { status: 204, headers: legacySiteHeaders });
    return new NextResponse(null, {
      status: 405,
      headers: { ...legacySiteHeaders, Allow: "GET" },
    });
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
