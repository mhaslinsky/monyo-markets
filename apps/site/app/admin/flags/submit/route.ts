import { AUDIT_REASON_LIMIT, isFeatureFlagName, isFeatureFlagValue, isMarketId } from "@monyo-markets/contract";
import {
  actionThrottle, adminRefusal, createActionForm, hasAdminAccess, MANAGE_COOKIE, redirectAfterActionWrite, signedAction, signedCookies,
} from "@monyo-markets/site-server";
import { authResponse, protectedSession } from "../../../../auth.ts";
import { readSiteConfig } from "../../../../config.ts";
import { currentSiteRequest } from "../../../../instrumentation-node.ts";
import { readStateRevision } from "../../../../snapshots.ts";

const location = "/admin?tab=economy";
const throttle = actionThrottle(Date.now);

async function handle(request: Request) {
  const config = readSiteConfig();
  const { headers } = request;
  const send = (status: number, headers: Record<string, string> = {}, body = "") => authResponse({ status, headers, body });
  if (headers.get("host")?.toLowerCase() !== config.host.toLowerCase() || new URL(request.url).search) return send(400);
  if (headers.has("expect")) return send(417, { Connection: "close" });
  const access = protectedSession(headers, config);
  if (access.refusal) return authResponse(access.refusal);
  if ((currentSiteRequest()?.method ?? request.method) !== "POST") return send(405, { Allow: "POST" });
  if (!config.action) return send(404);

  const form = createActionForm(config);
  const fields = await form.read({
    body: request, origin: headers.get("origin"), fetchSite: headers.get("sec-fetch-site"),
  }, access.session);
  if (!(fields instanceof Map)) return authResponse(fields);
  const requestId = fields.get("requestId");
  const flag = fields.get("flag");
  const value = fields.get("value");
  const reason = fields.get("reason")?.trim();
  if (fields.size !== 5 || !isMarketId(requestId) || !isFeatureFlagName(flag) || !isFeatureFlagValue(value)
    || !reason || reason.length > AUDIT_REASON_LIMIT) return send(400);

  const flash = (notice: string) => signedCookies(config.secret, Date.now).sign(MANAGE_COOKIE,
    { notice, owner: form.token(access.session) }, 300, "/admin");
  const redirect = (notice: string) => send(303, { Location: location, "Set-Cookie": flash(notice) });
  try {
    const snapshot = readStateRevision(true);
    if (snapshot.fallback) return send(503, {}, "Settings unavailable.");
    if (!hasAdminAccess(snapshot.value, access.userId)) return authResponse(adminRefusal());
    if (throttle(access.userId)) return redirect("Try again shortly.");

    const response = await signedAction(config.action, Date.now)({
      kind: "setFeatureFlag", actorId: access.userId, requestId, flag, value, reason,
    }, AbortSignal.timeout(16_000));
    const result = await response.json();
    if (!response.ok && result?.kind === "refused" && typeof result.text === "string" && result.text.length <= 256) {
      return redirect(result.text);
    }
    if (response.ok && result?.kind === "updated" && Number.isSafeInteger(result.revision) && result.revision >= 0) {
      const saved = await redirectAfterActionWrite(result.revision, readStateRevision, flash, { location });
      saved.headers["Set-Cookie"] ??= flash("Saved.");
      return authResponse(saved);
    }
  } catch {
    return redirect("Save unconfirmed.");
  }
  return redirect("Save unconfirmed.");
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
