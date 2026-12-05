import { NextResponse } from "next/server.js";
import type { NextRequest } from "next/server.js";
import { privateCacheHeaders, securityHeaders } from "./response-headers.ts";

export function proxy(request: NextRequest) {
  const headers = new Headers(securityHeaders);
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/_next/static/")) {
    headers.set("Cache-Control", privateCacheHeaders["Cache-Control"]);
  }

  if (pathname.length > 1 && pathname.endsWith("/")) {
    const destination = new URL(request.url);
    destination.pathname = pathname.slice(0, -1);
    return NextResponse.redirect(destination, { status: 308, headers });
  }
  return NextResponse.next({ headers });
}
