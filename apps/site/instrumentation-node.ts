import type { State } from "@monyo-markets/contract";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "../../packages/site-server/src/site-config.ts";
import { readSiteConfig } from "./config.ts";

type RequestContext = { target: string; results?: State; resultsMethod?: string };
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

function requestPath(target: string | undefined) {
  if (!target) return "-";
  const path = URL.parse(target, "http://localhost")?.pathname;
  return path?.startsWith("/") ? path : "-";
}

function isResultsRequest(rawPath: string) {
  if (rawPath.startsWith("/markets/")) return false;
  const resultsPath = /^\/+results\/*$/i;
  if (resultsPath.test(rawPath.replaceAll("\\", "/"))) return true;
  const pathname = URL.parse(rawPath, "http://localhost")?.pathname;
  try {
    return pathname !== undefined && resultsPath.test(decodeURIComponent(pathname));
  } catch {
    return false;
  }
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
    const context: RequestContext = { target };
    requestContext.enterWith(context);
    const rawPath = target.split("?", 1)[0];
    if (isResultsRequest(rawPath)) {
      response.once("close", () => { delete context.results; });
      // Route aliases through the proxy before Next can redirect them.
      if (rawPath !== "/results") request.url = "/results" + target.slice(rawPath.length);
      // The Fetch Request constructor rejects TRACE before the proxy can send 405.
      if (request.method === "TRACE") {
        context.resultsMethod = request.method;
        request.method = "OPTIONS";
      }
    }
    // Next redirects absolute-form targets before routing. Form handlers reject the original target.
    if (!target.startsWith("/")) {
      const path = URL.parse(target)?.pathname;
      if (path === PROBE_PATH || path === DISMISS_ANNOUNCEMENT_PATH) request.url = path;
    }
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const method = currentSiteRequest()?.resultsMethod ?? request.method;
    console.log(`${method ?? "-"} ${requestPath(originalRequestTarget(request))} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
