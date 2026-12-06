import { createAnnouncementDismiss, DISMISS_ANNOUNCEMENT_PATH, legacySiteHeaders, requestUrl } from "@monyo-markets/site-server";
import type { AuthResponse } from "@monyo-markets/site-server";
import type { NextApiRequest, NextApiResponse } from "next";
import { navigationRefusal, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { originalRequestTarget } from "../../../instrumentation-node.ts";
import { readStateSnapshot } from "../../../snapshots.ts";

export const config = { api: { bodyParser: false } };

export default async function handle(request: NextApiRequest, response: NextApiResponse) {
  const site = readSiteConfig();
  const target = originalRequestTarget(request);
  const send = ({ status, headers, body }: AuthResponse) => {
    response.writeHead(status, { ...legacySiteHeaders, ...headers }).end(body);
  };
  const reject = (status: number, headers: AuthResponse["headers"] = {}) => send({ status, headers, body: "" });

  try {
    requestUrl(target, site.origin);
    decodeURI(target ?? "");
  } catch {
    return reject(400);
  }
  if (request.headers.host?.toLowerCase() !== site.host.toLowerCase()) return reject(400);
  if (request.headers.expect !== undefined) return reject(417, { Connection: "close" });

  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(name, typeof value === "string" ? value : value.join(", "));
  }
  const method = request.method ?? "";
  const access = protectedSession(headers, site);
  if (access.refusal) return send(navigationRefusal({ method, headers }, access.refusal));
  if (target?.split("?", 1)[0] !== DISMISS_ANNOUNCEMENT_PATH) return reject(404);

  const dismiss = createAnnouncementDismiss(site, readStateSnapshot);
  return send(await dismiss({
    method, body: request, origin: request.headers.origin, fetchSite: headers.get("sec-fetch-site"),
  }, access.session));
}
