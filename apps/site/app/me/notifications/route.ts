import { createActionForm, signedAction } from "@monyo-markets/site-server";
import { authResponse, protectedSession, signedInSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";
import { currentSiteRequest } from "../../../instrumentation-node.ts";

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const send = (status: number, headers: Record<string, string> = {}, body = "") => authResponse({ status, headers, body });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase() || new URL(request.url).search) return send(400);
  if (headers.has("expect")) return send(417, { Connection: "close" });
  const access = signedInSession(headers, config.secret);
  if (!access) return send(401);
  if ((currentSiteRequest()?.method ?? request.method) !== "POST") return send(405, { Allow: "POST" });
  const unavailable = () => send(503, {}, "Result DMs could not be saved. Try again.");
  if (!config.action) return unavailable();

  const fields = await createActionForm(config).read({
    body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access.session);
  if (!(fields instanceof Map)) return authResponse(fields);
  const requestId = fields.get("requestId");
  const enabled = fields.get("enabled");
  if (fields.size !== 3 || !requestId || (enabled !== "on" && enabled !== "off")) return send(400);
  if (enabled === "on") {
    const { refusal } = protectedSession(headers, config);
    if (refusal) return authResponse(refusal);
  }
  try {
    const response = await signedAction(config.action, Date.now)({
      kind: "setResultDms", actorId: access.userId, requestId, enabled: enabled === "on",
    }, AbortSignal.timeout(2000));
    if (response.status >= 400 && response.status < 500) return send(response.status, {}, "Result DMs could not be saved. Try again.");
    return response.ok && (await response.json())?.kind === "updated" ? send(303, { Location: "/me" }) : unavailable();
  } catch {
    return unavailable();
  }
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
