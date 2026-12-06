import type { State } from "@monyo-markets/contract";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "../../packages/site-server/src/site-config.ts";
import { readSiteConfig } from "./config.ts";

export const leaderboardPath = "/leaderboard";
type LeaderboardRequest = { target: string; method: string | undefined; state?: State };
const processState = globalThis as typeof globalThis & {
  monyoServerRegistered?: boolean;
  monyoRequestTargets?: WeakMap<IncomingMessage, string>;
  monyoLeaderboardRequest?: AsyncLocalStorage<LeaderboardRequest | undefined>;
};
const leaderboardRequests = processState.monyoLeaderboardRequest ??= new AsyncLocalStorage<LeaderboardRequest | undefined>();

export function currentLeaderboardRequest() {
  return leaderboardRequests.getStore();
}

function prepareLeaderboardRequest(request: IncomingMessage, response: ServerResponse, target: string) {
  leaderboardRequests.enterWith(undefined);
  try {
    const path = URL.parse(target, "http://localhost")?.pathname;
    if (!path || decodeURIComponent(path).replace(/\/+$/, "").toLowerCase() !== leaderboardPath) return;
  } catch {
    return;
  }
  const context: LeaderboardRequest = { target, method: request.method };
  leaderboardRequests.enterWith(context);
  response.once("close", () => { delete context.state; });

  // Let the proxy decide status before Next redirects or decodes the path.
  const query = target.indexOf("?");
  request.url = leaderboardPath + (query < 0 ? "" : target.slice(query));
  // Fetch's Request rejects TRACE before the proxy can see it.
  if (request.method === "TRACE") request.method = "POST";
}

export function originalRequestTarget(request: IncomingMessage) {
  return processState.monyoRequestTargets?.get(request) ?? request.url;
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
    prepareLeaderboardRequest(request, response, target);
    // Next redirects absolute-form targets before routing. Form handlers reject the original target.
    if (!target.startsWith("/")) {
      const path = URL.parse(target)?.pathname;
      if (path === PROBE_PATH || path === DISMISS_ANNOUNCEMENT_PATH) request.url = path;
    }
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const method = currentLeaderboardRequest()?.method ?? request.method;
    console.log(`${method ?? "-"} ${requestPath(originalRequestTarget(request))} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
