import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DISMISS_ANNOUNCEMENT_PATH, PROBE_PATH } from "../../packages/site-server/src/site-config.ts";
import { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & {
  monyoServerRegistered?: boolean;
  monyoRequestTargets?: WeakMap<IncomingMessage, string>;
};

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
    const { request } = message as { request: IncomingMessage };
    const target = request.url;
    if (target === undefined) return;
    targets.set(request, target);
    // Next redirects absolute-form targets before routing. Form handlers reject the original target.
    if (!target.startsWith("/")) {
      const path = URL.parse(target)?.pathname;
      if (path === PROBE_PATH || path === DISMISS_ANNOUNCEMENT_PATH) request.url = path;
    }
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    console.log(`${request.method ?? "-"} ${requestPath(originalRequestTarget(request))} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
