import { authResponse, protectedSession } from "../../../auth.ts";
import { bankruptcyRoute } from "../../../bankruptcy.ts";
import { currentSiteRequest } from "../../../instrumentation-node.ts";
import { readSiteConfig } from "../../../config.ts";

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const reject = (status: number, extra: Record<string, string> = {}) => authResponse({ status, headers: extra, body: "" });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (headers.has("expect")) return reject(417, { Connection: "close" });
  if (new URL(request.url).search) return reject(400);
  const access = protectedSession(headers, config);
  if (access.refusal) return authResponse(access.refusal);
  return authResponse(await bankruptcyRoute().submit({
    method: currentSiteRequest()?.method ?? request.method, body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access));
}

export {
  handle as GET,
  handle as HEAD,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
  handle as OPTIONS,
};
