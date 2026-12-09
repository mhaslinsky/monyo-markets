import { isIP } from "node:net";
import { join } from "node:path";
import { exchangeSlackCode, siteCookies, slackUser, STATE_COOKIE } from "./site-auth.ts";
import type { parseCookies } from "./site-auth.ts";
import type { siteConfig } from "./config.ts";
import { START_PATH } from "./config.ts";
import { html, page } from "./site-html.ts";
import { parseDirectory, snapshotReader } from "./site-snapshots.ts";

type AuthConfig = Pick<ReturnType<typeof siteConfig>, "origin" | "secret" | "slack">;
type MembershipStatus = 200 | 403 | 503;
export type AuthResponse = { status: number; body: string; headers: Record<string, string | string[]> };

function reply(status: number, body = "", headers: AuthResponse["headers"] = {}): AuthResponse {
  return { status, body, headers };
}

function view(status: number, content: ReturnType<typeof html>) {
  return reply(status, page("Monyo Markets", content), { "Content-Type": "text/html; charset=utf-8" });
}

function refusal(status: number, message: string, signedIn: boolean, retry = false) {
  const retryLink = retry ? html`<p><a href="/auth/start">Try again</a></p>` : "";
  const signOut = signedIn ? html`<form method="post" action="/auth/logout"><button>Sign out</button></form>` : "";
  return view(status, html`<p>${message}</p>${retryLink}${signOut}`);
}

export function adminRefusal() {
  return refusal(403, "Admin access required.", true);
}

export function membershipRefusal(status: 403 | 503, signedIn: boolean, retry = false) {
  const message = status === 403 ? "You need to be in #monyo-markets to see this."
    : "Couldn't check channel membership. Try again.";
  return refusal(status, message, signedIn, retry);
}

export function callbackFailure(status: number, headers: AuthResponse["headers"] = {}) {
  const message = status === 429 ? "Too many sign-in requests." : "Couldn't sign in with Slack.";
  const failure = refusal(status, message, false, true);
  return { ...failure, headers: { ...failure.headers, ...headers } };
}

const returnOrigin = "https://placeholder.invalid";

function localReturnPath(next: unknown) {
  if (typeof next !== "string" || next.length > 512 || !next.startsWith("/") ||
      next.startsWith("//") || /[\\\p{Cc}#]/u.test(next)) return "/";
  const url = URL.parse(next, returnOrigin);
  if (!url || url.origin !== returnOrigin || url.pathname.startsWith("//")) return "/";
  try {
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === "/" || pathname === "/auth" || pathname.startsWith("/auth/")) return "/";
  } catch {
    return "/";
  }
  const target = url.pathname + url.search;
  return target.length <= 512 ? target : "/";
}

export function signInPage(head?: ReturnType<typeof html>, target?: string) {
  const next = localReturnPath(target);
  const href = next === "/" ? START_PATH : `${START_PATH}?next=${encodeURIComponent(next)}`;
  const markup = page("Monyo Markets", html`<a href="${href}">Sign in with Slack</a>`, head);
  return reply(200, markup, { "Content-Type": "text/html; charset=utf-8" });
}

export function isNavigation(mode: unknown, dest: unknown, accept: string | null | undefined) {
  if (mode != null || dest != null) return mode === "navigate" && dest === "document";
  return accept?.split(",").some((type) => type.split(";")[0].trim() === "text/html") ?? false;
}

export function createDirectoryMembership(dataDir: string, channel: string, now: () => number) {
  const readDirectory = snapshotReader(join(dataDir, "directory.json"), parseDirectory);
  return (userId: string | undefined):
    { status: 200; directory: ReturnType<typeof parseDirectory> } | { status: 403 | 503 } => {
    try {
      const directory = readDirectory();
      const age = now() - directory.updatedAt;
      if (directory.channel === channel && age <= 180_000 && age >= 0) {
        return userId && directory.members.has(userId) ? { status: 200, directory } : { status: 403 };
      }
    } catch {
      return { status: 503 };
    }
    return { status: 503 };
  };
}

function callbackParam(value: string, limit: number) {
  return value.length <= limit && /^[\x21-\x7e]+$/.test(value);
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
  return (connectingIp: string | string[] | null | undefined, remoteAddress = "") => {
    const minute = Math.floor(now() / 60_000);
    if (minute !== window) {
      requests.clear();
      window = minute;
    }
    const address = typeof connectingIp === "string" && isIP(connectingIp) ? connectingIp : remoteAddress;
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

export function createAuthHandlers({ now = Date.now, fetchToken = fetch } = {}) {
  const allowAuth = authThrottle(now);
  let exchanges = 0;

  function start(config: AuthConfig, next?: string | null) {
    const target = localReturnPath(next);
    const { url, cookie } = siteCookies(config.secret, now).start(config.slack, target === "/" ? undefined : target);
    return reply(302, "", { Location: url, "Set-Cookie": cookie });
  }

  async function callback(
    config: AuthConfig, query: URLSearchParams, cookies: ReturnType<typeof parseCookies>,
    membership: (userId: string) => { status: MembershipStatus }, sessionUser?: string,
  ) {
    const codes = query.getAll("code");
    const states = query.getAll("state");
    if (query.has("error") || codes.length !== 1 || states.length !== 1) return callbackFailure(400);
    const [code] = codes;
    const [state] = states;
    if (!callbackParam(code, 2048) || !callbackParam(state, 128)) return callbackFailure(400);
    const auth = siteCookies(config.secret, now);
    const signIn = auth.readState(cookies.get(STATE_COOKIE), state);
    if (!signIn?.nonce) return callbackFailure(400);
    if (exchanges >= 4) return callbackFailure(429);

    exchanges++;
    let token: string;
    try {
      token = await exchangeSlackCode(fetchToken, config.slack, code);
    } catch {
      return callbackFailure(502, { "Set-Cookie": auth.clearState() });
    } finally {
      exchanges--;
    }
    const userId = slackUser(token, config.slack, signIn.nonce, now());
    const clearState = auth.clearState();
    if (!userId) return callbackFailure(400, { "Set-Cookie": clearState });
    const { status } = membership(userId);
    if (status !== 200) {
      const denied = membershipRefusal(status, status === 503 && sessionUser !== undefined, true);
      denied.headers["Set-Cookie"] = status === 403 ? [clearState, auth.clearSession()] : clearState;
      return denied;
    }
    return reply(302, "", { Location: localReturnPath(signIn.next), "Set-Cookie": [clearState, auth.session(userId)] });
  }

  function logout(config: AuthConfig, origin: string | null | undefined, transferEncoding: unknown, contentLength: unknown) {
    if (origin !== config.origin) return reply(403);
    if (transferEncoding || (contentLength && contentLength !== "0")) {
      return reply(400, "", { Connection: "close" });
    }
    return reply(303, "", { Location: "/", "Set-Cookie": siteCookies(config.secret, now).clearSession() });
  }

  return { allowAuth, start, callback, logout };
}

export function refused(status: MembershipStatus) {
  return status === 200 ? reply(302, "", { Location: "/" }) : membershipRefusal(status, true);
}
