import { isPushPublicKey, isResultPushEndpoint, isResultPushKeys } from "@monyo-markets/contract";
import type { SetResultPush } from "@monyo-markets/contract";
import { createActionForm, signedAction } from "@monyo-markets/site-server";
import { authResponse, protectedSession, signedInSession } from "../../../auth.ts";
import { readSiteConfig } from "../../../config.ts";

export async function POST(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const send = (status: number) => authResponse({ status, headers: {}, body: "" });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase() || new URL(request.url).search) return send(400);
  if (headers.has("expect")) return authResponse({ status: 417, headers: { Connection: "close" }, body: "" });
  const access = signedInSession(headers, config.secret);
  if (!access) return send(401);
  if (!config.action) return send(503);

  const fields = await createActionForm(config, 4096).read({
    body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access.session);
  if (!(fields instanceof Map)) return authResponse(fields);
  const requestId = fields.get("requestId");
  const endpoint = fields.get("endpoint");
  const keys = fields.size === 3 ? null : { p256dh: fields.get("p256dh"), auth: fields.get("auth") };
  if (!requestId || !isResultPushEndpoint(endpoint) || (keys && (fields.size !== 5 || !isResultPushKeys(keys)))) return send(400);
  if (keys) {
    if (!isPushPublicKey(config.vapidPublicKey)) return send(503);
    const { refusal } = protectedSession(headers, config);
    if (refusal) return authResponse(refusal);
  }
  const action: SetResultPush = { kind: "setResultPush", endpoint, keys };
  try {
    const response = await signedAction(config.action, Date.now)({ ...action, actorId: access.userId, requestId }, AbortSignal.timeout(2000));
    if (response.status >= 400 && response.status < 500) return send(response.status);
    return send(response.ok && (await response.json())?.kind === "updated" ? 204 : 503);
  } catch {
    return send(503);
  }
}
