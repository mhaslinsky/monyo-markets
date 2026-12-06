import { createBalanceProbe, PROBE_PATH } from "@monyo-markets/site-server";
import { authResponse, isBackgroundRequest, navigationRefusal, protectedSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { decodeLocalPath } from "../../../trailing-slash.ts";

const probePath = decodeLocalPath(PROBE_PATH);
let balanceProbe: ReturnType<typeof createBalanceProbe> | undefined;

async function handle(request: Request) {
  const { headers, method } = request;
  const config = readSiteConfig();
  const reject = (status: number, headers: Record<string, string> = {}) => authResponse({ status, headers, body: "" });

  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase()) return reject(400);
  if (headers.has("expect")) return reject(417, { Connection: "close" });
  const { pathname, search } = new URL(request.url);
  if (probePath === null || decodeLocalPath(pathname) !== probePath) return reject(400);
  try {
    decodeURI(search);
  } catch {
    return reject(400);
  }

  const access = protectedSession(headers, config);
  if (access.refusal) return authResponse(navigationRefusal(request, access.refusal));
  const destination = headers.get("sec-fetch-dest");
  const document = !isBackgroundRequest(headers) && (destination === null || destination === "document");
  balanceProbe ??= createBalanceProbe(config, Date.now, console.log);
  return authResponse(await balanceProbe({
    method, body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, { ...access, document, location: config.origin + probePath }));
}

export {
  handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS,
};
