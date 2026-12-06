import { CALLBACK_PATH, callbackFailure, getSession, isNavigation, START_PATH } from "@monyo-markets/site-server";
import { NextResponse } from "next/server.js";
import type { NextRequest } from "next/server.js";
import { authResponse, protectedRefusal, siteAuth } from "./auth.ts";
import { readSiteConfig } from "./config.ts";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";
import { decodeLocalPath, trailingSlashLocationHeader, trailingSlashRoute } from "./trailing-slash.ts";

const publicPaths = new Set(["/healthz", "/robots.txt", "/site.css", START_PATH, CALLBACK_PATH, trailingSlashRoute]);
const sessionOnly = new Set(["/auth/logout", "/refused"]);

const errorDocument = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Something went wrong</title></head>
  <body><main><h1>Something went wrong</h1><a href="/">Home</a></main></body>
</html>`;

export function proxy(request: NextRequest) {
  const headers = new Headers(securityHeaders);
  const { pathname, search } = request.nextUrl;
  const staticAsset = pathname.startsWith("/_next/static/");
  if (!staticAsset) {
    headers.set("Cache-Control", privateCacheHeaders["Cache-Control"]);
  }

  const callback = pathname === CALLBACK_PATH;
  if (callback) headers.set("Referrer-Policy", callbackSecurityHeaders["Referrer-Policy"]);
  const reject = (status: number, headers: Record<string, string> = {}) =>
    authResponse(callback ? callbackFailure(status, headers) : { status, headers, body: "" }, callback);
  const decoded = decodeLocalPath(pathname);
  if (decoded === null) return reject(400);
  try {
    decodeURI(search);
  } catch {
    return reject(400);
  }

  const config = readSiteConfig();
  const incoming = request.headers;
  const redirecting = pathname.length > 1 && pathname.endsWith("/");
  const canonicalPath = redirecting ? pathname.replace(/\/+$/, "") : pathname;
  if (canonicalPath !== "/healthz" && incoming.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (incoming.has("expect")) return reject(417, { Connection: "close" });

  if (!redirecting && !publicPaths.has(pathname) && !staticAsset) {
    const refusal = sessionOnly.has(pathname)
      ? (getSession(incoming.get("cookie"), config.secret) ? null : { status: 401, headers: {}, body: "" })
      : protectedRefusal(incoming, config);

    if (refusal?.status === 401 && request.method === "GET" &&
        !["rsc", "next-router-prefetch", "purpose", "sec-purpose"].some(name => incoming.has(name)) &&
        isNavigation(incoming.get("sec-fetch-mode"), incoming.get("sec-fetch-dest"), incoming.get("accept"))) {
      const auth = siteAuth();
      return auth.allowAuth(incoming.get("cf-connecting-ip"))
        ? authResponse(auth.signIn(config)) : reject(429);
    }
    if (refusal) return authResponse(refusal);
    if (decoded === "/500" || decoded.toLowerCase() === "/_global-error") {
      headers.set("Content-Type", "text/html; charset=utf-8");
      return new NextResponse(errorDocument, { status: 500, headers });
    }
  }

  if (!redirecting && !incoming.has(trailingSlashLocationHeader)) {
    return NextResponse.next({ headers });
  }

  const forwarded = new Headers(incoming);
  forwarded.delete(trailingSlashLocationHeader);
  if (redirecting) forwarded.set(trailingSlashLocationHeader, canonicalPath + search);
  return NextResponse.next({ headers, request: { headers: forwarded } });
}
