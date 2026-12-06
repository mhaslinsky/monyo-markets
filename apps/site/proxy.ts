import { CALLBACK_PATH } from "@monyo-markets/site-server";
import { NextResponse } from "next/server.js";
import type { NextRequest } from "next/server.js";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";
import { decodeLocalPath, trailingSlashLocationHeader } from "./trailing-slash.ts";

const errorDocument = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Something went wrong</title></head>
  <body><main><h1>Something went wrong</h1><a href="/">Home</a></main></body>
</html>`;

export function proxy(request: NextRequest) {
  const headers = new Headers(securityHeaders);
  const { pathname, search } = request.nextUrl;
  if (!pathname.startsWith("/_next/static/")) {
    headers.set("Cache-Control", privateCacheHeaders["Cache-Control"]);
  }

  const decoded = decodeLocalPath(pathname);
  if (decoded === null) return new NextResponse(null, { status: 400, headers });
  if (decoded === CALLBACK_PATH) headers.set("Referrer-Policy", callbackSecurityHeaders["Referrer-Policy"]);
  if (decoded === "/500" || decoded.toLowerCase() === "/_global-error") {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new NextResponse(errorDocument, { status: 500, headers });
  }

  const redirecting = pathname.length > 1 && pathname.endsWith("/");
  if (!redirecting && !request.headers.has(trailingSlashLocationHeader)) {
    return NextResponse.next({ headers });
  }

  const forwarded = new Headers(request.headers);
  forwarded.delete(trailingSlashLocationHeader);
  if (redirecting) forwarded.set(trailingSlashLocationHeader, pathname.replace(/\/+$/, "") + search);
  return NextResponse.next({ headers, request: { headers: forwarded } });
}
