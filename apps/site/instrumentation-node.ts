import type { Market, State } from "@monyo-markets/contract";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "../../packages/site-server/src/site-config.ts";
import { readSiteConfig } from "./config.ts";

export const leaderboardPath = "/leaderboard";
type RequestContext = {
  target: string;
  method: string | undefined;
  closed: boolean;
  market?: { state: State; stored: Market };
  leaderboard?: State;
  profilePath?: string;
  profile?: { state: State; viewer: string; subject: string };
};
const processState = globalThis as typeof globalThis & {
  monyoServerRegistered?: boolean;
  monyoRequestTargets?: WeakMap<IncomingMessage, string>;
  monyoRequestContext?: AsyncLocalStorage<RequestContext>;
};
const requestContext = processState.monyoRequestContext ??= new AsyncLocalStorage<RequestContext>();

export function currentSiteRequest() {
  return requestContext.getStore();
}

export function originalRequestTarget(request: IncomingMessage) {
  return processState.monyoRequestTargets?.get(request) ?? request.url;
}

function prepareLeaderboardRequest(request: IncomingMessage, target: string) {
  try {
    const path = URL.parse(target, "http://localhost")?.pathname;
    if (!path || decodeURIComponent(path).replace(/\/+$/, "").toLowerCase() !== leaderboardPath) return;
  } catch {
    return;
  }
  // Let the proxy decide status before Next redirects or decodes the path.
  const query = target.indexOf("?");
  request.url = leaderboardPath + (query < 0 ? "" : target.slice(query));
  // Fetch's Request rejects TRACE before the proxy can see it.
  if (request.method === "TRACE") request.method = "POST";
}

function profileTargetPath(target: string, rawPath: string) {
  const isProfile = (path: string) => path === "/me" || path.startsWith("/me/") ||
    path === "/players" || path.startsWith("/players/");
  const path = URL.parse(target, "http://localhost")?.pathname;
  if (path && isProfile(path)) return path;
  if (/^\/[\\/]/.test(rawPath)) {
    const collapsed = rawPath.replace(/^[\\/]+/, "/");
    if (isProfile(collapsed)) return collapsed;
  }
  if (!path) return;

  try {
    const decodedPath = decodeURIComponent(path).toLowerCase();
    if (isProfile(decodedPath)) {
      // Give the proxy the original pathname before Next handles the alias.
      return "/players";
    }
  } catch {
    return;
  }
}

function requestPath(target: string | undefined) {
  if (!target) return "-";
  const path = URL.parse(target, "http://localhost")?.pathname;
  return path?.startsWith("/") ? path : "-";
}

export function registerNodeServer() {
  if (processState.monyoServerRegistered) return;
  try {
    readSiteConfig();
  } catch (error) {
    // Next keeps its listener open when production instrumentation throws.
    writeSync(process.stderr.fd, `Invalid site configuration: ${(error as Error).message}\n`);
    process.exit(1);
  }
  const targets = processState.monyoRequestTargets ??= new WeakMap();
  // Capture the path before Next rewrites it and the status after it sends the response.
  subscribe("http.server.request.start", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const target = request.url;
    if (target === undefined) return;
    targets.set(request, target);
    const rawPath = target.split("?", 1)[0];
    const rawMarket = rawPath.startsWith("/markets/");
    const profilePath = rawMarket ? undefined : profileTargetPath(target, rawPath);
    // Node publishes this before dispatching the request to Next.
    const context: RequestContext = { target, method: request.method, closed: false, profilePath };
    requestContext.enterWith(context);
    response.once("close", () => {
      context.closed = true;
      delete context.market;
      delete context.leaderboard;
      delete context.profile;
    });
    // A multi-segment market ID must reach the proxy before Next redirects or resolves it.
    if (rawMarket && /[/\\]/.test(rawPath.slice("/markets/".length))) request.url = "/markets";
    else if (profilePath) {
      // The proxy needs to see repeated slashes and TRACE before Next rejects or rewrites them.
      request.url = profilePath.includes("//") ? "/players" : profilePath + target.slice(rawPath.length);
      if (request.method === "TRACE") request.method = "POST";
    } else prepareLeaderboardRequest(request, target);
    // Next redirects absolute-form targets before routing. Form handlers reject the original target.
    if (!target.startsWith("/")) {
      const path = URL.parse(target)?.pathname;
      if (path === PROBE_PATH || path === DISMISS_ANNOUNCEMENT_PATH) request.url = path;
    }
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const method = currentSiteRequest()?.method ?? request.method;
    console.log(`${method ?? "-"} ${requestPath(originalRequestTarget(request))} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
