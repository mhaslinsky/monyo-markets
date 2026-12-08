import type { IncomingMessage } from "node:http";
import { actionCsrf, actionThrottle, balanceClient, readActionForm } from "./actions.ts";
import type { AuthResponse } from "./site-auth-routes.ts";
import { PROBE_COOKIE } from "./site-auth.ts";
import type { parseCookies } from "./site-auth.ts";
import { PROBE_PATH } from "./config.ts";
import type { siteConfig } from "./config.ts";
import { signedCookies } from "./site-cookies.ts";
import { html, page } from "./site-html.ts";

const allow = "GET, POST";
const flashAge = 15;

type SiteConfig = ReturnType<typeof siteConfig>;
type ActionFormConfig = Pick<SiteConfig, "origin" | "secret">;
type ProbeConfig = Pick<SiteConfig, "action"> & ActionFormConfig;
type FormRequest = {
  body?: IncomingMessage | Request;
  origin: string | null | undefined;
  fetchSite: string | null | undefined;
};

function reply(status: number, headers: AuthResponse["headers"] = {}, body = ""): AuthResponse {
  return { status, headers, body };
}

export function createActionForm({ origin, secret }: ActionFormConfig, limit?: number) {
  const csrf = actionCsrf(secret);
  return {
    token: csrf.token,
    async read(request: FormRequest, session: string) {
      const close = { Connection: "close" };
      if (request.origin !== origin || (request.fetchSite != null && request.fetchSite !== "same-origin")) {
        return reply(403, close);
      }
      if (!request.body) return reply(400, close);
      const fields = await readActionForm(request.body, limit);
      if (typeof fields === "number") return reply(fields, close);
      return csrf.valid(session, fields.get("csrf")) ? fields : reply(403);
    },
  };
}

export function createBalanceProbe(config: ProbeConfig, now: () => number, log: (line: string) => void) {
  const probe = config.action && balanceClient(config.action, now, log);
  const allowAction = actionThrottle(now);
  const form = createActionForm(config);
  const flash = signedCookies(config.secret, now);

  return async (request: FormRequest & { method: string | undefined }, {
    cookies, userId, session, document = true, location = PROBE_PATH,
  }: {
    cookies: ReturnType<typeof parseCookies>;
    userId: string;
    session: string;
    document?: boolean;
    location?: string;
  }) => {
    if (!probe) return reply(404);
    if (request.method === "GET") {
      const result = document ? flash.verify(PROBE_COOKIE, cookies.get(PROBE_COOKIE), flashAge) : undefined;
      let message = "";
      if (result?.userId === userId) {
        if (result.balance === null) message = "No player yet";
        if (typeof result.balance === "number") message = `Balance: ${result.balance}`;
        if (typeof result.notice === "string") message = result.notice;
      }
      const body = page("Monyo Markets", html`${message ? html`<p>${message}</p>` : ""}<form method="post" action="${PROBE_PATH}">
        <input type="hidden" name="csrf" value="${form.token(session)}"><button>Check balance</button></form>`);
      const headers: AuthResponse["headers"] = { "Content-Type": "text/html; charset=utf-8" };
      if (document && cookies.has(PROBE_COOKIE)) headers["Set-Cookie"] = flash.clear(PROBE_COOKIE);
      return reply(200, headers, body);
    }
    if (request.method !== "POST") return reply(405, { Allow: allow });
    const fields = await form.read(request, session);
    if (!(fields instanceof Map)) return fields;
    if (fields.size !== 1) return reply(400);
    const retryAfter = allowAction(userId);
    if (retryAfter) return reply(429, { "Retry-After": String(retryAfter) });
    const result = await probe(userId);
    if (result.kind === "refused" && result.status === 429) {
      return reply(429, { "Retry-After": result.retryAfter });
    }
    const payload = result.kind === "ok" ? { balance: result.balance }
      : { notice: result.kind === "refused" ? result.text : "Balance unavailable." };
    return reply(303, {
      Location: location, "Set-Cookie": flash.sign(PROBE_COOKIE, { userId, ...payload }, flashAge),
    });
  };
}
