import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STATE_COOKIE = "__Host-monyo-state";
export const SESSION_COOKIE = "__Host-monyo-session";
const STATE_SECONDS = 600;
const SESSION_SECONDS = 12 * 60 * 60;
const slackIssuer = "https://slack.com";

type SlackConfig = { clientId: string; clientSecret: string; teamId: string; redirectUri: string };

export function parseCookies(header = "") {
  const cookies = new Map<string, string>();
  if (header === "") return cookies;
  for (const pair of header.split(";")) {
    const match = /^([!#$%&'*+.^_`|~\w-]+)=(.*)$/.exec(pair.trim());
    if (!match) throw new Error("Malformed cookie");
    const [, name, rawValue] = match;
    const value = rawValue.replace(/^"(.*)"$/, "$1");
    if (/[^\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]/.test(value)) throw new Error("Malformed cookie");
    if (cookies.has(name) && (name === STATE_COOKIE || name === SESSION_COOKIE)) throw new Error("Duplicate auth cookie");
    cookies.set(name, value);
  }
  return cookies;
}

function cookie(name: string, value: string, seconds: number) {
  return `${name}=${value}; Max-Age=${seconds}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

export function siteCookies(secret: string, now: () => number) {
  function mac(purpose: string, payload: string) {
    return createHmac("sha256", secret).update(purpose).update(":").update(payload).digest();
  }

  function sign(purpose: string, data: object, seconds: number) {
    const payload = Buffer.from(JSON.stringify({ ...data, issuedAt: now() })).toString("base64url");
    return cookie(purpose, `${payload}.${mac(purpose, payload).toString("base64url")}`, seconds);
  }

  function verify(purpose: string, value: string | undefined, seconds: number): Record<string, unknown> | undefined {
    const match = /^([\w-]+)\.([\w-]+)$/.exec(value ?? "");
    if (!match) return;
    const [, payload, signature] = match;
    const expected = mac(purpose, payload);
    const provided = Buffer.from(signature, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected) ||
        provided.toString("base64url") !== signature) return;
    try {
      const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (!Number.isSafeInteger(data?.issuedAt)) return;
      const age = now() - data.issuedAt;
      if (age < 0 || age >= seconds * 1000) return;
      return data;
    } catch {
      return undefined;
    }
  }

  return {
    start(config: SlackConfig) {
      const state = randomBytes(32).toString("base64url");
      const nonce = randomBytes(32).toString("base64url");
      const url = new URL("/openid/connect/authorize", slackIssuer);
      url.search = new URLSearchParams({
        response_type: "code", scope: "openid profile", client_id: config.clientId,
        redirect_uri: config.redirectUri, team: config.teamId, state, nonce,
      }).toString();
      return { url: url.href, cookie: sign(STATE_COOKIE, { state, nonce }, STATE_SECONDS) };
    },
    nonce(value: string | undefined, state: string | null) {
      const data = verify(STATE_COOKIE, value, STATE_SECONDS);
      if (data && data.state === state && typeof data.nonce === "string") return data.nonce;
    },
    user(value: string | undefined) {
      const userId = verify(SESSION_COOKIE, value, SESSION_SECONDS)?.userId;
      if (typeof userId === "string" && userId) return userId;
    },
    session: (userId: string) => sign(SESSION_COOKIE, { userId }, SESSION_SECONDS),
    clearSession: () => cookie(SESSION_COOKIE, "", 0),
    clearState: () => cookie(STATE_COOKIE, "", 0),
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
