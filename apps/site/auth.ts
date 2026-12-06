import {
  callbackFailure, createAuthHandlers, createDirectoryMembership, isNavigation, parseCookies, refused,
  SESSION_COOKIE, signInPage, siteCookies,
} from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";

const auth = createAuthHandlers();

function authResponse({ status, headers, body }: AuthResponse, callback: boolean) {
  const responseHeaders = new Headers({
    ...securityHeaders, ...privateCacheHeaders, "X-Robots-Tag": "noindex",
    ...(callback ? callbackSecurityHeaders : {}),
  });
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const field of value) responseHeaders.append(name, field);
    } else {
      responseHeaders.set(name, value);
    }
  }
  return new Response(body || null, { status, headers: responseHeaders });
}

export function authRoute(route: "start" | "callback" | "logout" | "refused") {
  const callback = route === "callback";
  const sessionOnly = route === "logout" || route === "refused";
  const method = route === "logout" ? "POST" : "GET";
  return async (request: Request) => {
    const headers = request.headers;
    const config = readSiteConfig();
    const send = (result: AuthResponse) => authResponse(result, callback);
    const reject = (status: number, headers: Record<string, string> = {}) =>
      send(callback ? callbackFailure(status, headers) : { status, headers, body: "" });

    if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
    if (headers.has("expect")) return reject(417, { Connection: "close" });
    const url = new URL(request.url);
    try {
      decodeURI(url.search);
    } catch {
      return reject(400);
    }
    if (!sessionOnly && !auth.allowAuth(headers.get("cf-connecting-ip"))) return reject(429);

    const cookies = parseCookies(headers.get("cookie") ?? undefined);
    const userId = siteCookies(config.secret, Date.now).user(cookies.get(SESSION_COOKIE));
    if (sessionOnly && !userId) {
      return request.method === "GET" &&
          isNavigation(headers.get("sec-fetch-mode"), headers.get("sec-fetch-dest"), headers.get("accept"))
        ? send(signInPage()) : reject(401);
    }
    if (request.method !== method) return reject(405, { Allow: method });

    switch (route) {
      case "start":
        return send(auth.start(config));
      case "callback":
        return send(await auth.callback(config, url.searchParams, cookies,
          createDirectoryMembership(config.dataDir, config.marketChannel, Date.now), userId));
      case "logout":
        return send(auth.logout(config, headers.get("origin"), headers.get("transfer-encoding"), headers.get("content-length")));
      case "refused":
        return send(refused(createDirectoryMembership(config.dataDir, config.marketChannel, Date.now)(userId).status));
    }
  };
}
