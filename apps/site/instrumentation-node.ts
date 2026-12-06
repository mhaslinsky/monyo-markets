import type { Market, State } from "@monyo-markets/contract";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "../../packages/site-server/src/site-config.ts";
import { readSiteConfig } from "./config.ts";

type RequestContext = {
  target: string;
  closed: boolean;
  market?: { state: State; stored: Market };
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

function profileTargetPath(target: string) {
  const isProfile = (path: string) => path === "/me" || path.startsWith("/me/") ||
    path === "/players" || path.startsWith("/players/");
  const path = URL.parse(target, "http://localhost")?.pathname;
  if (path && isProfile(path)) return path;
  if (/^\/[\\/]/.test(target)) {
    const rawPath = target.split("?", 1)[0].replace(/^[\\/]+/, "/");
    if (isProfile(rawPath)) return rawPath;
  }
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
  const profileTraceRequests = new WeakSet<IncomingMessage>();
  // Capture the path before Next rewrites it and the status after it sends the response.
  subscribe("http.server.request.start", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const target = request.url;
    if (target === undefined) return;
    targets.set(request, target);
    const rawPath = target.split("?", 1)[0];
    const profilePath = rawPath.startsWith("/markets/") ? undefined : profileTargetPath(target);
    // Node publishes this before dispatching the request to Next.
    const context: RequestContext = { target, closed: false, profilePath };
    requestContext.enterWith(context);
    response.once("close", () => {
      context.closed = true;
      delete context.market;
      delete context.profile;
    });
    // Repeated slashes must reach the profile gate before Next redirects.
    if (profilePath) request.url = profilePath.includes("//")
      ? "/players" : profilePath + target.slice(rawPath.length);
    // Fetch rejects TRACE before the profile gate can return 405.
    if (profilePath && request.method === "TRACE") {
      profileTraceRequests.add(request);
      request.method = "POST";
    }
    // A multi-segment market ID must reach the proxy before Next redirects or resolves it.
    if (rawPath.startsWith("/markets/") && /[/\\]/.test(rawPath.slice("/markets/".length))) request.url = "/markets";
    // Next redirects absolute-form targets before routing. Form handlers reject the original target.
    if (!target.startsWith("/")) {
      const path = URL.parse(target)?.pathname;
      if (path === PROBE_PATH || path === DISMISS_ANNOUNCEMENT_PATH) request.url = path;
    }
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const method = profileTraceRequests.has(request) ? "TRACE" : request.method ?? "-";
    console.log(`${method} ${requestPath(originalRequestTarget(request))} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
