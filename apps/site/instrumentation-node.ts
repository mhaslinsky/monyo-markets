import { subscribe } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readSiteConfig } from "./config.ts";

const processState = globalThis as typeof globalThis & { monyoServerRegistered?: boolean };

function requestPath(request: IncomingMessage) {
  if (!request.url) return "-";
  const path = URL.parse(request.url, "http://localhost")?.pathname;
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
  const paths = new WeakMap<IncomingMessage, string>();
  // Capture the path before Next rewrites it and the status after it sends the response.
  subscribe("http.server.request.start", message => {
    const { request } = message as { request: IncomingMessage };
    paths.set(request, requestPath(request));
  });
  subscribe("http.server.response.finish", message => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    console.log(`${request.method ?? "-"} ${paths.get(request) ?? requestPath(request)} ${response.statusCode}`);
  });
  processState.monyoServerRegistered = true;
}
