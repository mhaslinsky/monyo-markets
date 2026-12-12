import { isPushPublicKey, isResultPushEndpoint, isResultPushKeys } from "@monyo-markets/contract";
import type { SetResultPush } from "@monyo-markets/contract";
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
  const unavailable = () => send(503, {}, "Device notifications could not be saved.");
  if (!config.action) return unavailable();

  const fields = await createActionForm(config, 4096).read({
    body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access.session);
  if (!(fields instanceof Map)) return authResponse(fields);
  const requestId = fields.get("requestId");
  if (!requestId) return send(400);
  const removeAll = fields.size === 3 && fields.get("enabled") === "off";
  let action: SetResultPush;
  if (removeAll) {
    action = { kind: "setResultPush", endpoint: null, keys: null };
  } else {
    const endpoint = fields.get("endpoint");
    if (!isResultPushEndpoint(endpoint)) return send(400);
    const keys = fields.size === 3 ? null : { p256dh: fields.get("p256dh"), auth: fields.get("auth") };
    if (keys && (fields.size !== 5 || !isResultPushKeys(keys))) return send(400);
    if (keys) {
      if (!isPushPublicKey(config.vapidPublicKey)) return unavailable();
      const { refusal } = protectedSession(headers, config);
      if (refusal) return authResponse(refusal);
    }
    action = { kind: "setResultPush", endpoint, keys };
  }
  try {
    const response = await signedAction(config.action, Date.now)({ ...action, actorId: access.userId, requestId }, AbortSignal.timeout(2000));
    if (response.status >= 400 && response.status < 500) return send(response.status, {}, "Device notifications could not be saved.");
    if (!response.ok || (await response.json())?.kind !== "updated") return unavailable();
    return removeAll ? send(303, { Location: "/me" }) : send(204);
  } catch {
    return unavailable();
  }
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
