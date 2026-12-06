import { Readable } from "node:stream";
import { createBalanceProbe, legacySiteHeaders, PROBE_PATH, requestUrl } from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import type { NextApiRequest, NextApiResponse } from "next";
import { isBackgroundRequest, navigationRefusal, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { originalRequestTarget } from "../../../instrumentation-node.ts";
import { decodeLocalPath } from "../../../trailing-slash.ts";

// App Router rejects some HTTP methods before the handler can return the probe's Allow header.
export const config = { api: { bodyParser: false } };
const probePath = decodeLocalPath(PROBE_PATH);
let balanceProbe: ReturnType<typeof createBalanceProbe> | undefined;

function requestHeaders(request: NextApiRequest) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) {
      for (const field of value) headers.append(name, field);
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  return headers;
}

export default async function handle(request: NextApiRequest, response: NextApiResponse) {
  const site = readSiteConfig();
  const method = request.method ?? "";
  const target = originalRequestTarget(request) ?? "";
  const send = ({ status, headers, body }: AuthResponse) => {
    response.writeHead(status, { ...legacySiteHeaders, ...headers }).end(body);
  };
  const reject = (status: number, headers: AuthResponse["headers"] = {}) => send({ status, headers, body: "" });

  try {
    requestUrl(target, site.origin);
  } catch {
    return reject(400);
  }
  if (request.headers.host?.toLowerCase() !== site.host.toLowerCase()) return reject(400);
  if (request.headers.expect !== undefined) return reject(417, { Connection: "close" });
  try {
    decodeURI(target);
  } catch {
    return reject(400);
  }

  const headers = requestHeaders(request);
  const access = protectedSession(headers, site);
  if (access.refusal) return send(navigationRefusal({ method, headers }, access.refusal));
  if (probePath === null || target.split("?", 1)[0] !== probePath) return reject(404);
  const destination = headers.get("sec-fetch-dest");
  const document = !isBackgroundRequest(headers) && (destination === null || destination === "document");
  const location = site.origin + probePath;
  let body: Request | undefined;
  if (method === "POST") {
    const init: RequestInit & { duplex: "half" } = {
      method, headers, duplex: "half",
      body: Readable.toWeb(request, { strategy: { highWaterMark: 0 } }) as ReadableStream<Uint8Array>,
    };
    body = new Request(location, init);
  }
  balanceProbe ??= createBalanceProbe(site, Date.now, console.log);
  return send(await balanceProbe({
    method, body, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, { ...access, document, location }));
}
