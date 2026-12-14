import {
  callbackFailure, createAuthHandlers, createDirectoryMembership, getSession, html, isNavigation, membershipRefusal,
  parseCookies, refused, SESSION_COOKIE, signInPage,
} from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import { readSiteConfig } from "./config.ts";
import { callbackSecurityHeaders, privateCacheHeaders, securityHeaders } from "./response-headers.ts";

import { appColor, manifestPath, registrationPath, shortName, touchIconPath } from "./pwa.ts";
import { colorModeSrc } from "./app/color-mode-script.ts";

const installHead = html`<script src="${colorModeSrc}"></script>
<link rel="manifest" href="${manifestPath}">
<link rel="apple-touch-icon" href="${touchIconPath}">
<meta name="theme-color" content="${appColor}">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${shortName}">
<script async src="${registrationPath}"></script>`;

const processState = globalThis as typeof globalThis & { monyoSiteAuth?: ReturnType<typeof createAuthHandlers> };
let membership: ReturnType<typeof createDirectoryMembership> | undefined;

export function siteAuth() {
  // Next bundles the proxy and route handlers separately.
  return processState.monyoSiteAuth ??= createAuthHandlers();
}

function directoryMembership(config: ReturnType<typeof readSiteConfig>) {
  return membership ??= createDirectoryMembership(config.dataDir, config.marketChannel, Date.now);
}

export function signedInSession(headers: Pick<Headers, "get">, secret: string) {
  const cookies = parseCookies(headers.get("cookie") ?? undefined);
  const session = cookies.get(SESSION_COOKIE);
  const userId = getSession(cookies, secret);
  return session && userId ? { cookies, session, userId } : undefined;
}

export function protectedSession(headers: Pick<Headers, "get">, config = readSiteConfig()) {
  const session = signedInSession(headers, config.secret);
  if (!session) return { refusal: { status: 401, headers: {}, body: "" } };
  const access = directoryMembership(config)(session.userId);
  return access.status === 200 ? { ...session, directory: access.directory }
    : { refusal: membershipRefusal(access.status, true) };
}

export function protectedRefusal(headers: Pick<Headers, "get">, config = readSiteConfig()) {
  return protectedSession(headers, config).refusal ?? null;
}

export function navigationRefusal(request: Pick<Request, "headers" | "method">, refusal: AuthResponse, target?: string) {
  const { headers, method } = request;
  if (refusal.status === 401 && method === "GET" && !isBackgroundRequest(headers) &&
      isNavigation(headers.get("sec-fetch-mode"), headers.get("sec-fetch-dest"), headers.get("accept"))) {
    return signInPage(installHead, target);
  }
  return refusal;
}

export function isBackgroundRequest(headers: Headers) {
  const mode = headers.get("sec-fetch-mode");
  if (mode !== null && mode !== "navigate") return true;
  if (headers.has("rsc") || headers.has("next-router-prefetch")) return true;
  return ["sec-purpose", "purpose"].some(name =>
    headers.get(name)?.split(/[;,]/).some(value => value.trim().toLowerCase() === "prefetch"));
}

export function authResponse({ status, headers, body }: AuthResponse, callback = false) {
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
    if (!sessionOnly && headers.has("service-worker-navigation-preload")) {
      return send({ status: 204, headers: {}, body: "" });
    }
    const url = new URL(request.url);
    try {
      decodeURI(url.search);
    } catch {
      return reject(400);
    }
    const cookies = parseCookies(headers.get("cookie") ?? undefined);
    const userId = getSession(cookies, config.secret);
    if (sessionOnly && !userId) return reject(401);
    if (request.method !== method) return reject(405, { Allow: method });
    if (route === "start" && isBackgroundRequest(headers)) return reject(401);
    const auth = siteAuth();
    if (!sessionOnly && !auth.allowAuth(headers.get("cf-connecting-ip"))) return reject(429);

    switch (route) {
      case "start":
        return send(auth.start(config, url.searchParams.get("next")));
      case "callback":
        return send(await auth.callback(config, url.searchParams, cookies, directoryMembership(config), userId ?? undefined));
      case "logout":
        return send(auth.logout(config, headers.get("origin"), headers.get("transfer-encoding"), headers.get("content-length")));
      case "refused":
        return send(refused(directoryMembership(config)(userId ?? undefined).status));
    }
  };
}
