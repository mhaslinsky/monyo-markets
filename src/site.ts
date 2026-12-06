import { activeTheme } from "@monyo-markets/contract";
import {
  actionCsrf, actionThrottle, ANNOUNCEMENT_COOKIE, balanceClient, CALLBACK_PATH, callbackFailure, cookie,
  createAuthHandlers, createDirectoryMembership, isNavigation, membershipRefusal, parseCookies, PROBE_COOKIE,
  readActionForm, refused, SESSION_COOKIE, signedCookies, signInPage, siteConfig, siteCookies, snapshotReader, START_PATH,
} from "@monyo-markets/site-server";
import { createServer } from "node:http";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { join } from "node:path";
import { html, page } from "./site-html.ts";
import { renderLeaderboard } from "./site-leaderboard.ts";
import { DISMISS_ANNOUNCEMENT_PATH, renderLobby } from "./site-lobby.ts";
import { renderMarketPage } from "./site-market-page.ts";
import { STYLESHEET } from "./site-lobby-style.ts";
import { SITE_SCRIPT } from "./site-script.ts";
import { renderProfile } from "./site-profiles-page.ts";
import { renderResults } from "./site-results.ts";
import { getEntry, isAnnouncementId, parseState } from "@monyo-markets/contract";

const PROBE_PATH = "/probe/balance";
const PROBE_COOKIE_AGE = 15;
const ANNOUNCEMENT_COOKIE_AGE = 30 * 24 * 60 * 60;
const PUBLIC = new Set([START_PATH, CALLBACK_PATH, "/healthz", "/favicon.ico", "/robots.txt", "/site.css", "/site.js"]);
const SESSION_ONLY = new Set(["/auth/logout", "/refused"]);
const HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Robots-Tag": "noindex",
};
export { siteConfig };

type SiteRequest = Pick<IncomingMessage, "headers" | "method" | "url"> & {
  body?: IncomingMessage;
  socket?: { remoteAddress?: string };
};
type Reply = { status: number; body: string; headers: OutgoingHttpHeaders };
type RouteInput = {
  request: SiteRequest; url: URL; cookies: ReturnType<typeof parseCookies>; userId?: string;
};

function reply(status: number, body = "", headers: OutgoingHttpHeaders = {}): Reply {
  return { status, body, headers };
}

function view(status: number, content: ReturnType<typeof html>) {
  return reply(status, page("Monyo Markets", content), { "Content-Type": "text/html; charset=utf-8" });
}

function requestUrl(target: string | undefined, origin: string) {
  if (!target || !target.startsWith("/") || /^\/[\\/]/.test(target) || /[\x00-\x20\x7f#]/.test(target)) {
    throw new Error("Malformed request URL");
  }
  return new URL(target, origin);
}

export function createSiteHandler(config: ReturnType<typeof siteConfig>, {
  now = Date.now, fetchToken = fetch, log = console.log, logSnapshotError = console.error,
  logMarketError = (id: string, error: unknown) => console.error("Lobby market render failed", id, error),
} = {}) {
  const readState = snapshotReader(join(config.dataDir, "state.json"), parseState,
    () => logSnapshotError("state.json reload failed"));
  readState();
  const membership = createDirectoryMembership(config.dataDir, config.marketChannel, now);
  const auth = siteCookies(config.secret, now);
  const authHandlers = createAuthHandlers({ now, fetchToken });
  const probe = config.action && balanceClient(config.action, now, log);
  const allowAction = actionThrottle(now);
  const csrf = actionCsrf(config.secret);
  const flash = signedCookies(config.secret, now);

  async function actionForm(request: SiteRequest, session: string) {
    const { origin, "sec-fetch-site": fetchSite } = request.headers;
    const close = { Connection: "close" };
    if (origin !== config.origin || (fetchSite !== undefined && fetchSite !== "same-origin")) {
      return reply(403, "", close);
    }
    if (!request.body) return reply(400, "", close);
    const fields = await readActionForm(request.body);
    if (typeof fields === "number") return reply(fields, "", close);
    if (!csrf.valid(session, fields.get("csrf"))) return reply(403);
    return fields;
  }

  async function dismissAnnouncement(request: SiteRequest, session: string) {
    if (request.method !== "POST") return reply(405, "", { Allow: "POST" });
    const fields = await actionForm(request, session);
    if (!(fields instanceof Map)) return fields;
    const id = fields.get("id");
    if (fields.size !== 2 || !isAnnouncementId(id)) return reply(400);
    const headers: OutgoingHttpHeaders = { Location: `${config.origin}/` };
    if (readState().announcement?.id === id) {
      headers["Set-Cookie"] = cookie(ANNOUNCEMENT_COOKIE, id, ANNOUNCEMENT_COOKIE_AGE);
    }
    return reply(303, "", headers);
  }

  async function balanceProbe(request: SiteRequest, cookies: RouteInput["cookies"], userId: string, session: string) {
    if (!probe) return reply(404);
    if (request.method === "GET") {
      const result = flash.verify(PROBE_COOKIE, cookies.get(PROBE_COOKIE), PROBE_COOKIE_AGE);
      let message = "";
      if (result?.userId === userId) {
        if (result.balance === null) message = "No player yet";
        if (typeof result.balance === "number") message = `Balance: ${result.balance}`;
        if (typeof result.notice === "string") message = result.notice;
      }
      const page = view(200, html`${message ? html`<p>${message}</p>` : ""}<form method="post" action="${PROBE_PATH}">
        <input type="hidden" name="csrf" value="${csrf.token(session)}"><button>Check balance</button></form>`);
      if (cookies.has(PROBE_COOKIE)) page.headers["Set-Cookie"] = flash.clear(PROBE_COOKIE);
      return page;
    }
    if (request.method !== "POST") return reply(405, "", { Allow: "GET, POST" });
    const fields = await actionForm(request, session);
    if (!(fields instanceof Map)) return fields;
    if (fields.size !== 1) return reply(400);
    const retryAfter = allowAction(userId);
    if (retryAfter) return reply(429, "", { "Retry-After": retryAfter });
    const result = await probe(userId);
    if (result.kind === "refused" && result.status === 429) {
      return reply(429, "", { "Retry-After": result.retryAfter });
    }
    const payload = result.kind === "ok" ? { balance: result.balance }
      : { notice: result.kind === "refused" ? result.text : "Balance unavailable." };
    return reply(303, "", {
      Location: PROBE_PATH, "Set-Cookie": flash.sign(PROBE_COOKIE, { userId, ...payload }, PROBE_COOKIE_AGE),
    });
  }

  const routes = new Map<string, { method: string; handle: (input: RouteInput) => Reply | Promise<Reply> }>([
    ["/healthz", { method: "GET", handle: () => reply(200, "ok", { "Content-Type": "text/plain; charset=utf-8" }) }],
    ["/favicon.ico", { method: "GET", handle: () => reply(204) }],
    ["/robots.txt", { method: "GET", handle: () => reply(200, "User-agent: *\nDisallow: /\n", { "Content-Type": "text/plain; charset=utf-8" }) }],
    ["/site.css", { method: "GET", handle: () => reply(200, STYLESHEET, { "Content-Type": "text/css; charset=utf-8" }) }],
    ["/site.js", { method: "GET", handle: () => reply(200, SITE_SCRIPT, { "Content-Type": "text/javascript; charset=utf-8" }) }],
    [START_PATH, { method: "GET", handle: () => authHandlers.start(config) }],
    [CALLBACK_PATH, { method: "GET", handle: ({ url, cookies, userId }) =>
      authHandlers.callback(config, url.searchParams, cookies, membership, userId) }],
    ["/auth/logout", { method: "POST", handle: ({ request: { headers } }) =>
      authHandlers.logout(config, headers.origin, headers["transfer-encoding"], headers["content-length"]) }],
    ["/refused", { method: "GET", handle: ({ userId }) => refused(membership(userId).status) }],
  ]);

  async function dispatch(request: SiteRequest, url: URL, path: string, rejectExpectation: boolean): Promise<Reply> {
    if (path !== "/healthz" && request.headers.host?.toLowerCase() !== config.host.toLowerCase()) return reply(400);
    if (rejectExpectation) return reply(417);
    const { headers } = request;

    const cookies = parseCookies(request.headers.cookie);
    const session = cookies.get(SESSION_COOKIE);
    const userId = auth.user(session);
    if (!PUBLIC.has(path)) {
      if (!userId || !session) {
        return request.method === "GET" && isNavigation(headers["sec-fetch-mode"], headers["sec-fetch-dest"], headers.accept)
          ? signInPage() : reply(401);
      }
      if (!SESSION_ONLY.has(path)) {
        const access = membership(userId);
        if (access.status !== 200) return membershipRefusal(access.status, true);
        if (path === PROBE_PATH) return balanceProbe(request, cookies, userId, session);
        if (path === DISMISS_ANNOUNCEMENT_PATH) return dismissAnnouncement(request, session);
        const state = readState();
        const renderedAt = now();
        const theme = activeTheme(renderedAt, state.themeOverride);
        const player = /^\/players\/([^/]+)$/.exec(path);
        if (path === "/me" || player) {
          if (request.method !== "GET") return reply(405, "", { Allow: "GET" });
          const subject = player ? decodeURIComponent(player[1]) : userId;
          if (player && (!/^[UW][A-Z0-9]{2,}$/.test(subject) ||
            (!getEntry(state.players, subject) && !access.directory.members.has(subject)))) return reply(404);
          return reply(200, renderProfile(state, userId, subject, access.directory.profiles, renderedAt, undefined, theme),
            { "Content-Type": "text/html; charset=utf-8" });
        }
        if (path === "/leaderboard") {
          if (request.method !== "GET") return reply(405, "", { Allow: "GET" });
          return reply(200, renderLeaderboard(state, userId, access.directory.profiles, renderedAt, undefined, theme),
            { "Content-Type": "text/html; charset=utf-8" });
        }
        if (path === "/results") {
          if (request.method !== "GET") return reply(405, "", { Allow: "GET" });
          return reply(200, renderResults(state, userId, access.directory.profiles, renderedAt, undefined, theme),
            { "Content-Type": "text/html; charset=utf-8" });
        }
        if (path === "/") {
          if (request.method !== "GET") return reply(405, "", { Allow: "GET" });
          const announcementForm = state.announcement && {
            csrf: csrf.token(session), dismissedId: cookies.get(ANNOUNCEMENT_COOKIE),
          };
          const lobby = renderLobby(state, userId, access.directory.profiles, renderedAt,
            config.slackWorkspaceUrl, logMarketError, theme, announcementForm);
          return reply(200, lobby, { "Content-Type": "text/html; charset=utf-8" });
        }
        if (path === "/markets" || path.startsWith("/markets/")) {
          const id = path.slice("/markets/".length);
          if (request.method !== "GET") return reply(405, "", { Allow: "GET" });
          const market = renderMarketPage(state, id, userId, access.directory.profiles, renderedAt, config.slackWorkspaceUrl, theme);
          return market === undefined ? view(404, html`<h1>Market not found</h1><a href="/">Markets</a>`)
            : reply(200, market, { "Content-Type": "text/html; charset=utf-8" });
        }
      }
    }
    const route = routes.get(path);
    if (!route) return reply(404);
    if (request.method !== route.method) return reply(405, "", { Allow: route.method });
    if ((path === START_PATH || path === CALLBACK_PATH) &&
        !authHandlers.allowAuth(headers["cf-connecting-ip"], request.socket?.remoteAddress)) return reply(429);
    return route.handle({ request, url, cookies, userId });
  }

  return async (request: SiteRequest, rejectExpectation = false) => {
    let path = "-";
    let url: URL | undefined;
    try {
      url = requestUrl(request.url, config.origin);
      const rawPath = request.url?.split("?", 1)[0] ?? "";
      const marketPath = rawPath.startsWith("/markets/");
      path = marketPath ? rawPath : url.pathname;
      decodeURI(marketPath ? url.search : request.url ?? "");
    } catch {
      url = undefined;
    }
    let response = reply(400);
    if (url) {
      try {
        response = await dispatch(request, url, path, rejectExpectation);
      } catch {
        response = reply(500);
      }
    }
    const isCallback = path === CALLBACK_PATH;
    if (isCallback && response.status >= 400 && !response.body) {
      const failure = callbackFailure(response.status);
      response = { ...failure, headers: { ...failure.headers, ...response.headers } };
    }
    log(`${request.method ?? "-"} ${path} ${response.status}`);
    response.headers = {
      ...HEADERS, "Referrer-Policy": isCallback ? "no-referrer" : "same-origin",
      ...response.headers,
      ...(rejectExpectation ? { Connection: "close" } : {}),
    };
    return response;
  };
}

export function startSite(env = process.env) {
  const config = siteConfig(env);
  const handle = createSiteHandler(config);
  async function send(request: IncomingMessage, response: ServerResponse, rejectExpectation = false) {
    const result = await handle({
      headers: request.headers, method: request.method, url: request.url, socket: request.socket, body: request,
    }, rejectExpectation);
    response.writeHead(result.status, result.headers).end(result.body);
  }
  const unsupported = (request: IncomingMessage, response: ServerResponse) => send(request, response, true);
  return createServer(send).on("checkExpectation", unsupported).on("checkContinue", unsupported)
    .on("clientError", (_error, socket) => socket.destroy()).listen(config.port, "0.0.0.0");
}

if (import.meta.main) startSite();
