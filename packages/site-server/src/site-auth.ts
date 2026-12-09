import { randomBytes } from "node:crypto";
import { signedCookies } from "./site-cookies.ts";

export const STATE_COOKIE = "__Host-monyo-state";
export const SESSION_COOKIE = "__Host-monyo-session";
const STATE_SECONDS = 600;
const SESSION_SECONDS = 12 * 60 * 60;
const slackIssuer = "https://slack.com";

type SlackConfig = { clientId: string; clientSecret: string; teamId: string; redirectUri: string };

export const PROBE_COOKIE = "__Host-monyo_probe";
export const ANNOUNCEMENT_COOKIE = "__Host-monyo-announcement";
export const TRADE_COOKIE = "__Secure-monyo-trade";

export const CREATE_COOKIE = "__Secure-monyo-create";

export const CREATE_NOTICE_COOKIE = "__Secure-monyo-create-notice";

export const MANAGE_COOKIE = "__Secure-monyo-manage";
export const BANKRUPTCY_COOKIE = "__Secure-monyo-bankruptcy";

export const PLAYER_ADMIN_COOKIE = "__Secure-monyo-player-admin";

const siteCookieNames = new Set([STATE_COOKIE, SESSION_COOKIE, PROBE_COOKIE, ANNOUNCEMENT_COOKIE, TRADE_COOKIE, CREATE_COOKIE, CREATE_NOTICE_COOKIE, MANAGE_COOKIE, BANKRUPTCY_COOKIE, PLAYER_ADMIN_COOKIE]);

export function parseCookies(header = "") {
  const cookies = new Map<string, string | undefined>();
  for (const pair of header.split(";")) {
    const [rawName, ...parts] = pair.trim().split("=");
    const name = rawName.trim();
    if (!siteCookieNames.has(name)) continue;
    const rawValue = parts.join("=");
    const value = rawValue.replace(/^"(.*)"$/, "$1");
    const invalid = cookies.has(name) || name !== rawName || /[^\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]/.test(value);
    cookies.set(name, invalid || !value ? undefined : value);
  }
  return cookies;
}

export function getSession(
  cookieInput: string | null | undefined | ReturnType<typeof parseCookies>,
  secret: string,
  now = Date.now,
) {
  const cookies = cookieInput instanceof Map ? cookieInput : parseCookies(cookieInput ?? undefined);
  return siteCookies(secret, now).user(cookies.get(SESSION_COOKIE)) ?? null;
}

export function siteCookies(secret: string, now: () => number) {
  const { sign, verify, clear } = signedCookies(secret, now);
  function readState(value: string | undefined, state: string | null) {
    const data = verify(STATE_COOKIE, value, STATE_SECONDS);
    if (data && data.state === state && typeof data.nonce === "string") {
      return { nonce: data.nonce, next: data.next };
    }
  }

  return {
    start(config: SlackConfig, next?: string) {
      const state = randomBytes(32).toString("base64url");
      const nonce = randomBytes(32).toString("base64url");
      const url = new URL("/openid/connect/authorize", slackIssuer);
      url.search = new URLSearchParams({
        response_type: "code", scope: "openid profile", client_id: config.clientId,
        redirect_uri: config.redirectUri, team: config.teamId, state, nonce,
      }).toString();
      return { url: url.href, cookie: sign(STATE_COOKIE, { state, nonce, next }, STATE_SECONDS) };
    },
    nonce(value: string | undefined, state: string | null) {
      return readState(value, state)?.nonce;
    },
    readState,
    user(value: string | undefined) {
      const userId = verify(SESSION_COOKIE, value, SESSION_SECONDS)?.userId;
      if (typeof userId === "string" && userId) return userId;
    },
    session: (userId: string) => sign(SESSION_COOKIE, { userId }, SESSION_SECONDS),
    clearSession: () => clear(SESSION_COOKIE),
    clearState: () => clear(STATE_COOKIE),
  };
}

export async function exchangeSlackCode(fetchToken: typeof fetch, config: SlackConfig, code: string) {
  const response = await fetchToken(`${slackIssuer}/api/openid.connect.token`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) throw new Error("Slack token exchange failed");
  const { ok, id_token: token } = await response.json();
  if (ok !== true || typeof token !== "string") throw new Error("Slack returned no ID token");
  return token;
}

export function slackUser(token: string, config: SlackConfig, nonce: string, now: number) {
  const parts = token.split(".");
  if (parts.length !== 3 || !/^[\w-]+$/.test(parts[1])) return;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== slackIssuer || !audience.includes(config.clientId) ||
        (audience.length > 1 && claims.azp !== config.clientId) ||
        typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= now / 1000 ||
        claims.nonce !== nonce || claims["https://slack.com/team_id"] !== config.teamId) return;
    const userId = claims["https://slack.com/user_id"];
    if (typeof userId === "string" && userId) return userId;
  } catch {
    return undefined;
  }
}
