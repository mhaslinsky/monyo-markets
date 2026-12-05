import { activeTheme } from "@monyo-markets/contract";
import { createServer } from "node:http";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { join } from "node:path";
import {
  ANNOUNCEMENT_COOKIE, exchangeSlackCode, parseCookies, PROBE_COOKIE, SESSION_COOKIE, siteCookies, slackUser, STATE_COOKIE,
} from "./site-auth.ts";
import { actionCsrf, actionThrottle, balanceClient, readActionForm, siteActionConfig } from "./site-actions.ts";
import { cookie, signedCookies } from "./site-cookies.ts";
import { html, page } from "./site-html.ts";
import { renderLeaderboard } from "./site-leaderboard.ts";
import { DISMISS_ANNOUNCEMENT_PATH, renderLobby } from "./site-lobby.ts";
import { renderMarketPage } from "./site-market-page.ts";
import { STYLESHEET } from "./site-lobby-style.ts";
import { SITE_SCRIPT } from "./site-script.ts";
import { renderProfile } from "./site-profiles-page.ts";
import { renderResults } from "./site-results.ts";
import { parseDirectory, snapshotReader } from "./site-snapshots.ts";
import { getEntry, isAnnouncementId, parseState } from "@monyo-markets/contract";

const START_PATH = "/auth/start";
const PROBE_PATH = "/probe/balance";
const PROBE_COOKIE_AGE = 15;
const ANNOUNCEMENT_COOKIE_AGE = 30 * 24 * 60 * 60;
const CALLBACK_PATH = "/auth/callback";
const PUBLIC = new Set([START_PATH, CALLBACK_PATH, "/healthz", "/favicon.ico", "/robots.txt", "/site.css", "/site.js"]);
const SESSION_ONLY = new Set(["/auth/logout", "/refused"]);
const CHANNEL_REQUIRED = "You need to be in #monyo-markets to see this.";
const DIRECTORY_UNAVAILABLE = "Couldn't check channel membership. Try again.";
const SIGN_IN_FAILED = "Couldn't sign in with Slack.";
const HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' https://*.slack-edge.com https://secure.gravatar.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Robots-Tag": "noindex",
};
const SIGN_OUT = html`<form method="post" action="/auth/logout"><button>Sign out</button></form>`;

export function siteConfig(env: NodeJS.ProcessEnv) {
  function required(name: string) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
  }
  const origin = required("SITE_ORIGIN");
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin) throw new Error("SITE_ORIGIN must be an HTTPS origin");
  const slackWorkspaceUrl = required("SLACK_WORKSPACE_URL");
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.slack\.com\/$/.test(slackWorkspaceUrl)) {
    throw new Error("SLACK_WORKSPACE_URL must match https://<workspace>.slack.com/");
  }
  const secret = required("SESSION_SECRET");
  if (Buffer.byteLength(secret) < 32) throw new Error("SESSION_SECRET must be at least 32 bytes");
  const portValue = required("PORT");
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  return {
    origin, host: url.host, secret, port, slackWorkspaceUrl, dataDir: required("DATA_DIR"),
    action: siteActionConfig(env, secret),
    marketChannel: required("MARKET_CHANNEL_ID"),
    slack: {
      clientId: required("SLACK_CLIENT_ID"), clientSecret: required("SLACK_CLIENT_SECRET"),
      teamId: required("SLACK_TEAM_ID"), redirectUri: origin + CALLBACK_PATH,
    },
  };
}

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

function refusal(status: number, message: string, signedIn: boolean, retry = false) {
  const retryLink = retry ? html`<p><a href="/auth/start">Try again</a></p>` : "";
  return view(status, html`<p>${message}</p>${retryLink}${signedIn ? SIGN_OUT : ""}`);
}

function callbackParam(value: string, limit: number) {
  return value.length <= limit && /^[\x21-\x7e]+$/.test(value);
}

function navigation(headers: SiteRequest["headers"]) {
  const mode = headers["sec-fetch-mode"];
  const dest = headers["sec-fetch-dest"];
  if (mode !== undefined || dest !== undefined) return mode === "navigate" && dest === "document";
  return headers.accept?.split(",").some((type) => type.split(";")[0].trim() === "text/html") ?? false;
}

function clientBucket(address: string) {
  if (isIP(address) !== 6) return address;
  const hostname = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  const [leading, trailing] = hostname.split("::");
  const words = leading ? leading.split(":") : [];
  if (trailing !== undefined) {
    const end = trailing ? trailing.split(":") : [];
    words.push(...Array<string>(8 - words.length - end.length).fill("0"), ...end);
  }
  return `${words.slice(0, 4).join(":")}::/64`;
}

function authThrottle(now: () => number) {
  const requests = new Map<string, number>();
  let window = -1;
  return ({ headers, socket }: SiteRequest) => {
    const minute = Math.floor(now() / 60_000);
    if (minute !== window) {
      requests.clear();
      window = minute;
    }
    const connectingIp = headers["cf-connecting-ip"];
    const address = typeof connectingIp === "string" && isIP(connectingIp) ? connectingIp : socket?.remoteAddress ?? "";
    const client = clientBucket(address);
    const count = requests.get(client);
    if (count === 30) return false;
    if (count === undefined && requests.size >= 4096) {
      const oldest = requests.keys().next();
      if (!oldest.done) requests.delete(oldest.value);
    }
    requests.set(client, (count ?? 0) + 1);
    return true;
  };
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
  const readDirectory = snapshotReader(join(config.dataDir, "directory.json"), parseDirectory);
  const auth = siteCookies(config.secret, now);
  const allowAuth = authThrottle(now);
  const probe = config.action && balanceClient(config.action, now, log);
  const allowAction = actionThrottle(now);
  const csrf = actionCsrf(config.secret);
  const flash = signedCookies(config.secret, now);
  let exchanges = 0;

  function membership(userId: string | undefined):
    { status: 200; directory: ReturnType<typeof parseDirectory> } | { status: 403 | 503 } {
    try {
      const directory = readDirectory();
      const age = now() - directory.updatedAt;
      if (directory.channel === config.marketChannel && age <= 180_000 && age >= 0) {
        return userId && directory.members.has(userId) ? { status: 200, directory } : { status: 403 };
      }
    } catch {
      return { status: 503 };
    }
    return { status: 503 };
  }

  function membershipRefusal(status: number, signedIn: boolean, retry = false) {
    return refusal(status, status === 403 ? CHANNEL_REQUIRED : DIRECTORY_UNAVAILABLE, signedIn, retry);
  }

  async function callback({ url, cookies, userId: sessionUser }: RouteInput) {
    const { searchParams } = url;
    const codes = searchParams.getAll("code");
    const states = searchParams.getAll("state");
    if (searchParams.has("error") || codes.length !== 1 || states.length !== 1) return reply(400);
    const [code] = codes;
    const [state] = states;
    if (!callbackParam(code, 2048) || !callbackParam(state, 128)) return reply(400);
    const nonce = auth.nonce(cookies.get(STATE_COOKIE), state);
    if (!nonce) return reply(400);
    if (exchanges >= 4) return reply(429);

    exchanges++;
    let token: string;
    try {
      token = await exchangeSlackCode(fetchToken, config.slack, code);
    } catch {
      return reply(502, "", { "Set-Cookie": auth.clearState() });
    } finally {
      exchanges--;
    }
    const userId = slackUser(token, config.slack, nonce, now());
    const clearState = auth.clearState();
    if (!userId) return reply(400, "", { "Set-Cookie": clearState });
    const { status } = membership(userId);
    if (status !== 200) {
      const denied = membershipRefusal(status, status === 503 && sessionUser !== undefined, true);
      denied.headers["Set-Cookie"] = status === 403 ? [clearState, auth.clearSession()] : clearState;
      return denied;
    }
    return reply(302, "", { Location: "/", "Set-Cookie": [clearState, auth.session(userId)] });
  }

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
    [START_PATH, { method: "GET", handle: () => {
      const start = auth.start(config.slack);
      return reply(302, "", { Location: start.url, "Set-Cookie": start.cookie });
    } }],
    [CALLBACK_PATH, { method: "GET", handle: callback }],
    ["/auth/logout", { method: "POST", handle: ({ request }) => {
      const { headers } = request;
      if (headers.origin !== config.origin) return reply(403);
      if (headers["transfer-encoding"] || (headers["content-length"] && headers["content-length"] !== "0")) {
        return reply(400, "", { Connection: "close" });
      }
      return reply(303, "", { Location: "/", "Set-Cookie": auth.clearSession() });
    } }],
    ["/refused", { method: "GET", handle: ({ userId }) => {
      const { status } = membership(userId);
      return status === 200 ? reply(302, "", { Location: "/" }) : membershipRefusal(status, true);
    } }],
  ]);

  async function dispatch(request: SiteRequest, url: URL, path: string, rejectExpectation: boolean): Promise<Reply> {
    if (path !== "/healthz" && request.headers.host?.toLowerCase() !== config.host.toLowerCase()) return reply(400);
    if (rejectExpectation) return reply(417);
    if ((path === START_PATH || path === CALLBACK_PATH) && !allowAuth(request)) return reply(429);

    const cookies = parseCookies(request.headers.cookie);
    const session = cookies.get(SESSION_COOKIE);
    const userId = auth.user(session);
    if (!PUBLIC.has(path)) {
      if (!userId || !session) {
        return request.method === "GET" && navigation(request.headers)
          ? view(200, html`<a href="/auth/start">Sign in with Slack</a>`) : reply(401);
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
      const message = response.status === 429 ? "Too many sign-in requests." : SIGN_IN_FAILED;
      const failure = refusal(response.status, message, false, true);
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
